import {
  DEFAULT_CHART_OPTIONS,
  IntegrityTracker,
  SeriesStore,
  ViewportManager,
  analyzeRange,
  buildBase100Curve,
  compareRanges,
} from '../core/index.ts';
import type {
  Base100Point,
  Candle,
  CandleProvenanceRecord,
  ChartOptions,
  DataQualityReport,
  EpochMs,
  FeedConnectionState,
  HistoryLoadOptions,
  HistoryLoadReceipt,
  MarketUpdateEvent,
  PriceScaleMode,
  RangeAnalysisResult,
  RangeComparisonResult,
  SeriesDescriptor,
  SeriesRenderMode,
  TimeRange,
  Timeframe,
  UpdateReceipt,
  VisibleRange,
} from '../core/index.ts';
import { ChartInteractionController } from '../interaction/index.ts';
import {
  CanvasChartRenderer,
  PLOT_PADDING_TOP_PX,
} from '../renderer/index.ts';
import type {
  CrosshairRenderState,
  RangeOverlayState,
  RenderFrameData,
} from '../renderer/index.ts';
import type {
  AnalysisContextOptions,
  AnalysisContextSnapshot,
  ApexChartHandle,
  ChartDiagnostics,
  ChartEventListener,
  ChartEventMap,
  ChartEventType,
  DeepPartialChartOptions,
  Unsubscribe,
} from './types.ts';

function mergeOptions(partial?: DeepPartialChartOptions): ChartOptions {
  if (!partial) return DEFAULT_CHART_OPTIONS;
  return {
    timeframe: partial.timeframe ?? DEFAULT_CHART_OPTIONS.timeframe,
    renderMode: partial.renderMode ?? DEFAULT_CHART_OPTIONS.renderMode,
    theme: { ...DEFAULT_CHART_OPTIONS.theme, ...partial.theme },
    scale: { ...DEFAULT_CHART_OPTIONS.scale, ...partial.scale },
    integrity: { ...DEFAULT_CHART_OPTIONS.integrity, ...partial.integrity },
  };
}

/**
 * Creates a self-contained, framework-agnostic APEX Engine chart instance inside `container`.
 * Raw series data is strictly encapsulated inside private closure state (never on window or DOM).
 */
export function createChart(
  container: HTMLElement,
  partialOptions?: DeepPartialChartOptions,
): ApexChartHandle {
  let options = mergeOptions(partialOptions);
  let destroyed = false;

  let descriptor: SeriesDescriptor = {
    id: 'default',
    symbol: 'SYMBOL',
    pricePrecision: 2,
  };

  const store = new SeriesStore({
    timeframe: options.timeframe,
    outOfOrderPolicy: options.integrity.outOfOrderPolicy,
  });

  const viewport = new ViewportManager({
    scaleOptions: options.scale,
  });

  const integrity = new IntegrityTracker({
    maxEvents: options.integrity.maxQualityEvents,
  });

  let integrityLensVisible = options.integrity.enabled;
  let rangeSelectionMode = false;
  let selectedRange: TimeRange | null = null;
  let dragAnchorIndex: number | null = null;
  let dragCurrentIndex: number | null = null;
  let crosshair: CrosshairRenderState | null = null;
  let emptyStateMessage: string | null = null;
  let cachedGaps = integrity.buildReport({
    candles: [],
    timeframe: options.timeframe,
    nowMs: Date.now(),
  }).gaps;
  let gapsDirty = true;
  let lastIngestionMs = 0;

  const listeners = new Map<ChartEventType, Set<ChartEventListener<ChartEventType>>>();

  function emit<K extends ChartEventType>(event: K, payload: ChartEventMap[K]): void {
    if (destroyed) return;
    const set = listeners.get(event);
    if (!set || set.size === 0) return;
    for (const fn of Array.from(set)) {
      (fn as ChartEventListener<K>)(payload);
    }
  }

  function getTimestampAt(index: number): EpochMs | null {
    return store.getBarAt(index)?.timestampMs ?? null;
  }

  function refreshGapsIfNeeded(): void {
    if (!gapsDirty) return;
    gapsDirty = false;
    const report = integrity.buildReport({
      candles: store.getAllCandles(),
      timeframe: options.timeframe,
      calendar: descriptor.calendar,
      nowMs: Date.now(),
    });
    cachedGaps = report.gaps;
  }

  function buildRangeOverlay(): RangeOverlayState | null {
    if (store.length === 0) return null;
    if (dragAnchorIndex !== null && dragCurrentIndex !== null) {
      const a = Math.max(0, Math.min(store.length - 1, Math.round(dragAnchorIndex)));
      const b = Math.max(0, Math.min(store.length - 1, Math.round(dragCurrentIndex)));
      const fromIndex = Math.min(a, b);
      const toIndex = Math.max(a, b);
      const fromMs = getTimestampAt(fromIndex);
      const toMs = getTimestampAt(toIndex);
      if (fromMs === null || toMs === null) return null;
      return { fromMs, toMs, fromIndex, toIndex, isDragging: true };
    }
    if (selectedRange) {
      const fromIndex = Math.max(0, Math.min(store.length - 1, store.lowerBound(selectedRange.fromMs)));
      const upper = store.upperBound(selectedRange.toMs);
      const toIndex = Math.max(fromIndex, Math.min(store.length - 1, upper - 1));
      return {
        fromMs: selectedRange.fromMs,
        toMs: selectedRange.toMs,
        fromIndex,
        toIndex,
        isDragging: false,
      };
    }
    return null;
  }

  function getFrameData(): RenderFrameData {
    const plotDims = renderer.plotDimensions;
    viewport.resize(plotDims.width, plotDims.height);
    const totalBars = store.length;
    const timeScale = viewport.createTimeScale(totalBars);
    const bounds = timeScale.getVisibleBarBounds(1);
    const visibleFromIndex = bounds ? bounds.fromIndex : 0;
    const visibleCandles = bounds ? store.getVisibleSlice(bounds.fromIndex, bounds.toIndex) : [];
    const priceScale = viewport.createPriceScale(visibleCandles);
    const latestCandle = totalBars > 0 ? store.getBarAt(totalBars - 1) : null;

    if (integrityLensVisible) {
      refreshGapsIfNeeded();
    }

    return {
      options,
      timeframe: options.timeframe,
      pricePrecision: descriptor.pricePrecision ?? 2,
      totalBars,
      visibleFromIndex,
      visibleCandles,
      latestCandle,
      timeScale,
      priceScale,
      getTimestampAt,
      integrityLensVisible,
      gaps: integrityLensVisible ? cachedGaps : [],
      crosshair,
      rangeOverlay: buildRangeOverlay(),
      emptyStateMessage,
    };
  }

  const renderer = new CanvasChartRenderer(container, getFrameData);

  function notifyVisibleRange(): void {
    emit('visibleRangeChange', viewport.getVisibleRange(store.length, getTimestampAt));
  }

  function updateCrosshair(x: number, y: number): void {
    const totalBars = store.length;
    if (totalBars === 0) {
      crosshair = null;
      renderer.markOverlayDirty();
      return;
    }
    const timeScale = viewport.createTimeScale(totalBars);
    const bounds = timeScale.getVisibleBarBounds(1);
    const visibleCandles = bounds ? store.getVisibleSlice(bounds.fromIndex, bounds.toIndex) : [];
    const priceScale = viewport.createPriceScale(visibleCandles);

    const rawIndex = timeScale.xToIndex(x);
    const snappedIndex = Math.max(0, Math.min(totalBars - 1, Math.round(rawIndex)));
    const candle = store.getBarAt(snappedIndex);
    const snappedX = candle ? timeScale.indexToX(snappedIndex) : x;
    const price = priceScale ? priceScale.yToPrice(y - PLOT_PADDING_TOP_PX) : null;

    crosshair = {
      x: snappedX,
      y,
      index: snappedIndex,
      timestampMs: candle ? candle.timestampMs : null,
      price,
      candle,
    };
    renderer.markOverlayDirty();
    emit('crosshairMove', {
      timestampMs: crosshair.timestampMs,
      price: crosshair.price,
      candle: crosshair.candle,
    });
  }

  function computeRangeAnalysis(range: TimeRange): RangeAnalysisResult {
    const candles = store.getRangeByTime(range.fromMs, range.toMs);
    const qualityReport = integrity.buildReport({
      candles,
      timeframe: options.timeframe,
      calendar: descriptor.calendar,
      range,
      nowMs: Date.now(),
    });
    return analyzeRange({
      candles,
      descriptor,
      timeframe: options.timeframe,
      requestedRange: range,
      qualityReport,
      nowMs: Date.now(),
    });
  }

  const interaction = new ChartInteractionController({
    onPan(deltaXPx) {
      viewport.panByPixels(deltaXPx, store.length);
      renderer.markBaseDirty();
      renderer.markOverlayDirty();
      notifyVisibleRange();
    },
    onZoom(anchorXPx, zoomFactor) {
      viewport.zoomAtPixel(anchorXPx, zoomFactor, store.length);
      renderer.markBaseDirty();
      renderer.markOverlayDirty();
      notifyVisibleRange();
    },
    onPriceAxisZoom(factor) {
      const timeScale = viewport.createTimeScale(store.length);
      const bounds = timeScale.getVisibleBarBounds(1);
      const visible = bounds ? store.getVisibleSlice(bounds.fromIndex, bounds.toIndex) : [];
      const priceScale = viewport.createPriceScale(visible);
      if (!priceScale) return;
      viewport.zoomPriceAxis(factor, priceScale.bounds);
      renderer.markBaseDirty();
      renderer.markOverlayDirty();
    },
    onPriceAxisReset() {
      viewport.setAutoScalePrice(true);
      renderer.markBaseDirty();
      renderer.markOverlayDirty();
    },
    onCrosshairMove(x, y) {
      updateCrosshair(x, y);
    },
    onCrosshairLeave() {
      crosshair = null;
      renderer.markOverlayDirty();
      emit('crosshairMove', { timestampMs: null, price: null, candle: null });
    },
    onRangeDragStart(x) {
      if (store.length === 0) return;
      const idx = viewport.createTimeScale(store.length).xToIndex(x);
      dragAnchorIndex = idx;
      dragCurrentIndex = idx;
      renderer.markOverlayDirty();
    },
    onRangeDragMove(x) {
      if (store.length === 0 || dragAnchorIndex === null) return;
      dragCurrentIndex = viewport.createTimeScale(store.length).xToIndex(x);
      renderer.markOverlayDirty();
    },
    onRangeDragEnd(x) {
      if (store.length === 0 || dragAnchorIndex === null) return;
      dragCurrentIndex = viewport.createTimeScale(store.length).xToIndex(x);
      const a = Math.max(0, Math.min(store.length - 1, Math.round(dragAnchorIndex)));
      const b = Math.max(0, Math.min(store.length - 1, Math.round(dragCurrentIndex)));
      dragAnchorIndex = null;
      dragCurrentIndex = null;

      const fromMs = getTimestampAt(Math.min(a, b));
      const toMs = getTimestampAt(Math.max(a, b));
      if (fromMs !== null && toMs !== null) {
        selectedRange = { fromMs, toMs };
        const analysis = computeRangeAnalysis(selectedRange);
        renderer.markOverlayDirty();
        emit('rangeSelected', analysis);
      }
    },
    onClearRange() {
      selectedRange = null;
      dragAnchorIndex = null;
      dragCurrentIndex = null;
      renderer.markOverlayDirty();
      emit('rangeSelected', null);
    },
    onJumpToLive() {
      viewport.jumpToLive();
      renderer.markBaseDirty();
      renderer.markOverlayDirty();
      notifyVisibleRange();
    },
    isRangeModeActive() {
      return rangeSelectionMode;
    },
  });

  interaction.attach(renderer.interactiveElement);

  function doResize(width?: number, height?: number): void {
    if (destroyed) return;
    const rect = container.getBoundingClientRect();
    const w = width ?? (rect.width || container.clientWidth || 800);
    const h = height ?? (rect.height || container.clientHeight || 480);
    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    renderer.resize({ width: w, height: h }, dpr);
    const plotDims = renderer.plotDimensions;
    viewport.resize(plotDims.width, plotDims.height);
    notifyVisibleRange();
  }

  let resizeObserver: ResizeObserver | null = null;
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const { width, height } = entry.contentRect;
      if (width > 0 && height > 0) {
        doResize(width, height);
      }
    });
    resizeObserver.observe(container);
  }

  // Perform initial sizing
  doResize();

  function assertAlive(): boolean {
    return !destroyed;
  }

  return {
    setSeries(nextDescriptor: SeriesDescriptor): void {
      if (!assertAlive()) return;
      const symbolChanged =
        nextDescriptor.id !== descriptor.id || nextDescriptor.symbol !== descriptor.symbol;
      descriptor = nextDescriptor;
      if (symbolChanged) {
        integrity.reset();
        crosshair = null;
        if (selectedRange !== null) {
          selectedRange = null;
          emit('rangeSelected', null);
        }
      }
      gapsDirty = true;
      renderer.markBaseDirty();
      renderer.markOverlayDirty();
    },

    setHistory(candles: readonly Candle[], loadOptions?: HistoryLoadOptions): HistoryLoadReceipt {
      if (!assertAlive()) {
        return { acceptedCount: 0, rejectedCount: 0, duplicateCount: 0, totalCount: 0 };
      }
      if (loadOptions?.timeframe) {
        options = { ...options, timeframe: loadOptions.timeframe };
      }
      const outcome = store.setHistory(candles, loadOptions);
      if (store.length === 0) {
        crosshair = null;
      }
      if (loadOptions?.mode === 'prepend') {
        if (loadOptions.preserveVisibleRange !== false) {
          viewport.onBarsPrepended(outcome.prependedCount);
        }
      } else if (!loadOptions?.preserveVisibleRange) {
        viewport.jumpToLive();
      }
      gapsDirty = true;
      renderer.markBaseDirty();
      renderer.markOverlayDirty();
      notifyVisibleRange();
      return outcome.receipt;
    },

    pushUpdate(event: MarketUpdateEvent): UpdateReceipt {
      if (!assertAlive()) {
        return { status: 'rejected', timestampMs: 0, reason: 'Chart instance has been destroyed.' };
      }
      const nowMs = Date.now();
      if (descriptor.symbol && event.symbol !== descriptor.symbol) {
        const ts = event.kind === 'tick' ? event.timestampMs : event.candle.timestampMs;
        const reason = `Symbol mismatch: active series is ${descriptor.symbol}, received ${event.symbol}.`;
        const dq = integrity.recordEvent({
          kind: 'invalid_payload',
          severity: 'error',
          timestampMs: ts,
          detectedAtMs: nowMs,
          message: reason,
        });
        emit('dataQualityEvent', dq);
        return { status: 'rejected', timestampMs: ts, reason };
      }
      const tIngest0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const outcome = store.pushUpdate(event);
      lastIngestionMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - tIngest0;

      if (outcome.receipt.status === 'duplicate') {
        const dq = integrity.recordEvent({
          kind: 'duplicate_update',
          severity: 'info',
          timestampMs: outcome.receipt.timestampMs,
          detectedAtMs: nowMs,
          message: outcome.receipt.reason ?? 'Duplicate market update ignored.',
        });
        emit('dataQualityEvent', dq);
      } else if (outcome.receipt.status === 'out_of_order') {
        const dq = integrity.recordEvent({
          kind: 'out_of_order_update',
          severity: 'warning',
          timestampMs: outcome.receipt.timestampMs,
          detectedAtMs: nowMs,
          message: outcome.receipt.reason ?? 'Out-of-order market update received.',
        });
        emit('dataQualityEvent', dq);
      } else if (outcome.receipt.status === 'corrected') {
        const dq = integrity.recordEvent({
          kind: 'historical_correction',
          severity: 'info',
          timestampMs: outcome.receipt.timestampMs,
          detectedAtMs: nowMs,
          message: outcome.receipt.reason ?? 'Authoritative historical candle correction applied.',
        });
        emit('dataQualityEvent', dq);
      } else if (outcome.receipt.status === 'rejected') {
        const dq = integrity.recordEvent({
          kind: 'invalid_payload',
          severity: 'error',
          timestampMs: outcome.receipt.timestampMs,
          detectedAtMs: nowMs,
          message: outcome.receipt.reason ?? 'Invalid market update payload rejected.',
        });
        emit('dataQualityEvent', dq);
      }

      if (outcome.barAdded && outcome.affectedIndex === store.length - 1) {
        viewport.onLiveBarAppended(store.length);
      }

      if (
        outcome.receipt.status === 'accepted' ||
        outcome.receipt.status === 'corrected' ||
        outcome.barAdded
      ) {
        gapsDirty = true;
        renderer.markBaseDirty();
        renderer.markOverlayDirty();
        if (outcome.barAdded) {
          notifyVisibleRange();
        }
      }

      return outcome.receipt;
    },

    setTimeframe(timeframe: Timeframe): void {
      if (!assertAlive()) return;
      options = { ...options, timeframe };
      store.setTimeframe(timeframe);
      gapsDirty = true;
      renderer.markBaseDirty();
      renderer.markOverlayDirty();
    },

    setRenderMode(mode: SeriesRenderMode): void {
      if (!assertAlive()) return;
      options = { ...options, renderMode: mode };
      renderer.markBaseDirty();
    },

    setPriceScaleMode(mode: PriceScaleMode): void {
      if (!assertAlive()) return;
      viewport.setPriceScaleMode(mode);
      renderer.markBaseDirty();
      renderer.markOverlayDirty();
    },

    setAutoScalePrice(enabled: boolean): void {
      if (!assertAlive()) return;
      viewport.setAutoScalePrice(enabled);
      renderer.markBaseDirty();
      renderer.markOverlayDirty();
    },

    setVisibleRange(range: TimeRange): void {
      if (!assertAlive()) return;
      viewport.setVisibleTimeRange(
        range,
        (fromMs) => store.lowerBound(fromMs),
        (toMs) => Math.max(0, store.upperBound(toMs) - 1),
        store.length,
      );
      renderer.markBaseDirty();
      renderer.markOverlayDirty();
      notifyVisibleRange();
    },

    getVisibleRange(): VisibleRange | null {
      if (!assertAlive()) return null;
      return viewport.getVisibleRange(store.length, getTimestampAt);
    },

    jumpToLive(): void {
      if (!assertAlive()) return;
      viewport.jumpToLive();
      renderer.markBaseDirty();
      renderer.markOverlayDirty();
      notifyVisibleRange();
    },

    isAtLiveEdge(): boolean {
      if (!assertAlive()) return true;
      return viewport.isAtLiveEdge();
    },

    setIntegrityLensVisible(visible: boolean): void {
      if (!assertAlive()) return;
      integrityLensVisible = visible;
      if (visible) gapsDirty = true;
      renderer.markBaseDirty();
    },

    setRangeSelectionMode(enabled: boolean): void {
      if (!assertAlive()) return;
      rangeSelectionMode = enabled;
    },

    setSelectedRange(range: TimeRange | null): RangeAnalysisResult | null {
      if (!assertAlive()) return null;
      selectedRange = range;
      renderer.markOverlayDirty();
      if (!range) {
        emit('rangeSelected', null);
        return null;
      }
      const analysis = computeRangeAnalysis(range);
      emit('rangeSelected', analysis);
      return analysis;
    },

    getSelectedRange(): TimeRange | null {
      return selectedRange ? { ...selectedRange } : null;
    },

    setEmptyStateMessage(message: string | null): void {
      if (!assertAlive()) return;
      emptyStateMessage = message;
      renderer.markBaseDirty();
    },

    setTheme(theme: Partial<ChartOptions['theme']>): void {
      if (!assertAlive()) return;
      options = {
        ...options,
        theme: { ...options.theme, ...theme },
      };
      renderer.markBaseDirty();
      renderer.markOverlayDirty();
    },

    resize(width?: number, height?: number): void {
      doResize(width, height);
    },

    subscribe<K extends ChartEventType>(
      event: K,
      listener: ChartEventListener<K>,
    ): Unsubscribe {
      if (!assertAlive()) return () => {};
      let set = listeners.get(event);
      if (!set) {
        set = new Set();
        listeners.set(event, set);
      }
      const wrapped = listener as ChartEventListener<ChartEventType>;
      set.add(wrapped);
      return () => {
        set?.delete(wrapped);
      };
    },

    getRangeAnalysis(range: TimeRange): RangeAnalysisResult {
      return computeRangeAnalysis(range);
    },

    compareRanges(rangeA: TimeRange, rangeB: TimeRange): RangeComparisonResult {
      return compareRanges(computeRangeAnalysis(rangeA), computeRangeAnalysis(rangeB), Date.now());
    },

    getBase100RangeSeries(range: TimeRange): readonly Base100Point[] {
      const candles = store.getRangeByTime(range.fromMs, range.toMs);
      return buildBase100Curve(candles, options.timeframe);
    },

    getCandleProvenance(
      timestampMs: EpochMs,
      meta?: { readonly exchange?: string | null; readonly sourceMode?: string },
    ): CandleProvenanceRecord {
      return store.getCandleProvenance({
        timestampMs,
        symbol: descriptor.symbol,
        exchange: meta?.exchange ?? null,
        sourceMode: meta?.sourceMode ?? 'unknown',
      });
    },

    getAnalysisContext(ctxOpts: AnalysisContextOptions = {}): AnalysisContextSnapshot {
      const nowMs = Date.now();
      const visible = viewport.getVisibleRange(store.length, getTimestampAt);
      const targetRange = selectedRange ?? (visible ? { fromMs: visible.fromMs, toMs: visible.toMs } : null);
      const rangeAnalysis = targetRange ? computeRangeAnalysis(targetRange) : null;
      const comparativeAnalysis =
        ctxOpts.compareWithRangeA && targetRange
          ? compareRanges(
              computeRangeAnalysis(ctxOpts.compareWithRangeA),
              rangeAnalysis ?? computeRangeAnalysis(targetRange),
              nowMs,
            )
          : null;
      const allCandles = store.getAllCandles();
      const quality = integrity.buildReport({
        candles: allCandles,
        timeframe: options.timeframe,
        calendar: descriptor.calendar,
        nowMs,
      });
      const focusTs = ctxOpts.focusedCandleTimestampMs ?? store.getLastTimestampMs();
      const provenanceSummary =
        focusTs !== null
          ? store.getCandleProvenance({
              timestampMs: focusTs,
              symbol: descriptor.symbol,
              exchange: ctxOpts.exchange ?? null,
              sourceMode: ctxOpts.sourceMode ?? 'unknown',
            })
          : null;
      const lastBar = store.length > 0 ? store.getBarAt(store.length - 1) : null;
      return {
        schemaVersion: '1.0.0',
        generatedAtMs: nowMs,
        source: {
          mode: ctxOpts.sourceMode ?? 'unknown',
          symbol: descriptor.symbol,
          exchange: ctxOpts.exchange ?? null,
          timeframe: options.timeframe,
          connectionState: quality.connectionState,
        },
        ranges: {
          visible,
          selected: selectedRange,
        },
        candleSummary: {
          totalStoredBars: store.length,
          firstTimestampMs: store.getFirstTimestampMs(),
          lastTimestampMs: store.getLastTimestampMs(),
          latestClose: lastBar ? lastBar.close : null,
        },
        rangeAnalysis,
        comparativeAnalysis,
        dataQuality: quality,
        provenanceSummary,
        units: {
          prices: descriptor.currency ?? 'quote_currency',
          returns: 'percent',
          comparisonDeltas: 'percentage_points_and_absolute',
          timestamps: 'utc_epoch_ms',
        },
        methodology:
          'Deterministic descriptive statistics computed strictly on raw underlying OHLCV bars (never visually decimated candles). No forecasts or trading advice.',
        limitations: [
          'Context exports compact analytical summaries rather than unrestricted raw licensed market-data dumps.',
          'Without exchange holiday calendar metadata, non-trading gaps are classified honestly as unknown_coverage.',
        ],
      };
    },

    getDataQuality(range?: TimeRange): DataQualityReport {
      const candles = range
        ? store.getRangeByTime(range.fromMs, range.toMs)
        : store.getAllCandles();
      return integrity.buildReport({
        candles,
        timeframe: options.timeframe,
        calendar: descriptor.calendar,
        range,
        nowMs: Date.now(),
      });
    },

    getDiagnostics(): ChartDiagnostics {
      const m = renderer.getMetrics();
      return {
        totalBarCount: store.length,
        visibleBarCount: m.visibleBarCount,
        devicePixelRatio: m.devicePixelRatio,
        totalFrames: m.totalFrames,
        baseFrames: m.baseFrames,
        overlayFrames: m.overlayFrames,
        lastFrameMs: m.lastFrameMs,
        p50FrameMs: m.p50FrameMs,
        p95FrameMs: m.p95FrameMs,
        p99FrameMs: m.p99FrameMs,
        lastIngestionMs,
      };
    },

    setConnectionState(state: FeedConnectionState): void {
      if (!assertAlive()) return;
      const dq = integrity.setConnectionState(state, Date.now());
      gapsDirty = true;
      emit('connectionStateChange', state);
      if (dq) {
        emit('dataQualityEvent', dq);
      }
      if (integrityLensVisible) {
        renderer.markBaseDirty();
      }
    },

    destroy(): void {
      if (destroyed) return;
      destroyed = true;
      if (resizeObserver) {
        resizeObserver.disconnect();
        resizeObserver = null;
      }
      interaction.destroy();
      renderer.destroy();
      listeners.clear();
      store.clear();
      integrity.reset();
      crosshair = null;
      selectedRange = null;
      dragAnchorIndex = null;
      dragCurrentIndex = null;
    },
  };
}
