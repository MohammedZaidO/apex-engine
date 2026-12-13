import { decimateCandlesOhlc } from '../core/index.ts';
import type {
  Candle,
  ChartOptions,
  EpochMs,
  GapInterval,
  IndicatorConfig,
  IndicatorPoint,
  TimeRange,
  Timeframe,
  ViewportDimensions,
} from '../core/index.ts';
import type { PriceScale, TimeScale } from '../core/index.ts';

export const PRICE_AXIS_WIDTH_PX = 72;
export const TIME_AXIS_HEIGHT_PX = 28;
export const PLOT_PADDING_TOP_PX = 12;

export interface CrosshairRenderState {
  readonly x: number;
  readonly y: number;
  readonly index: number;
  readonly timestampMs: EpochMs | null;
  readonly price: number | null;
  readonly candle: Candle | null;
}

export interface RangeOverlayState {
  readonly fromMs: EpochMs;
  readonly toMs: EpochMs;
  readonly fromIndex: number;
  readonly toIndex: number;
  readonly isDragging: boolean;
}

export type HighlightedAnnotationMetric = 'return' | 'drawdown' | 'high' | 'low' | null;

export interface RangeAnnotationOverlay {
  readonly startIndex: number;
  readonly startOpen: number;
  readonly endIndex: number;
  readonly endClose: number;
  readonly returnPct: number | null;
  readonly highIndex: number | null;
  readonly highPrice: number | null;
  readonly lowIndex: number | null;
  readonly lowPrice: number | null;
  readonly drawdownPct: number | null;
  readonly drawdownPeakIndex: number | null;
  readonly drawdownPeakPrice: number | null;
  readonly drawdownTroughIndex: number | null;
  readonly drawdownTroughPrice: number | null;
  readonly warningCount: number;
}

export interface IndicatorRenderSlice {
  readonly config: IndicatorConfig;
  readonly points: readonly IndicatorPoint[];
  readonly latestValue: number | null;
}

export interface RenderFrameData {
  readonly options: ChartOptions;
  readonly timeframe: Timeframe;
  readonly pricePrecision: number;
  readonly totalBars: number;
  readonly visibleFromIndex: number;
  readonly visibleCandles: readonly Candle[];
  readonly latestCandle: Candle | null;
  readonly timeScale: TimeScale;
  readonly priceScale: PriceScale | null;
  readonly getTimestampAt: (index: number) => EpochMs | null;
  readonly integrityLensVisible: boolean;
  readonly gaps: readonly GapInterval[];
  readonly indicators: readonly IndicatorRenderSlice[];
  readonly crosshair: CrosshairRenderState | null;
  readonly rangeOverlay: RangeOverlayState | null;
  readonly rangeAnnotations: RangeAnnotationOverlay | null;
  readonly showRangeAnnotations: boolean;
  readonly highlightedMetric: HighlightedAnnotationMetric;
  readonly emptyStateMessage: string | null;
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatTimeAxisLabel(tsMs: EpochMs, timeframe: Timeframe, isMajor: boolean): string {
  const d = new Date(tsMs);
  const mon = MONTHS[d.getUTCMonth()] ?? 'Jan';
  const day = pad2(d.getUTCDate());
  const hh = pad2(d.getUTCHours());
  const mm = pad2(d.getUTCMinutes());
  const ss = pad2(d.getUTCSeconds());

  if (timeframe === '1d') {
    return `${mon} ${day}`;
  }
  if (isMajor) {
    return `${mon} ${day} ${hh}:${mm}`;
  }
  if (timeframe === '1s' || timeframe === '5s' || timeframe === '15s' || timeframe === '30s') {
    return `${hh}:${mm}:${ss}`;
  }
  return `${hh}:${mm}`;
}

export function formatCrosshairTime(tsMs: EpochMs, timeframe: Timeframe): string {
  const d = new Date(tsMs);
  const mon = MONTHS[d.getUTCMonth()] ?? 'Jan';
  const day = pad2(d.getUTCDate());
  const hh = pad2(d.getUTCHours());
  const mm = pad2(d.getUTCMinutes());
  const ss = pad2(d.getUTCSeconds());
  if (timeframe === '1d') {
    return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${day}`;
  }
  return `${mon} ${day} ${hh}:${mm}:${ss} UTC`;
}

/**
 * Dual-layer High-DPI Canvas 2D renderer.
 * - Base layer: grid, integrity gap bands, candlesticks/line, volume, axes, live price line.
 * - Overlay layer: crosshair, hovered candle highlight, axis readout badges, range selection box.
 * Uses dirty flags + requestAnimationFrame so rendering never exceeds display refresh rate.
 */
export class CanvasChartRenderer {
  #container: HTMLElement;
  #wrapper: HTMLDivElement;
  #baseCanvas: HTMLCanvasElement;
  #overlayCanvas: HTMLCanvasElement;
  #baseCtx: CanvasRenderingContext2D;
  #overlayCtx: CanvasRenderingContext2D;

  #width = 1;
  #height = 1;
  #dpr = 1;

  #baseDirty = true;
  #overlayDirty = true;
  #rafId: number | null = null;
  #destroyed = false;
  #getFrameData: () => RenderFrameData;

  #frameTimes = new Float64Array(120);
  #frameSampleCount = 0;
  #frameSampleCursor = 0;
  #totalFrames = 0;
  #baseFrames = 0;
  #overlayFrames = 0;
  #lastFrameMs = 0;
  #lastVisibleBarCount = 0;

  constructor(container: HTMLElement, getFrameData: () => RenderFrameData) {
    this.#container = container;
    this.#getFrameData = getFrameData;

    this.#wrapper = document.createElement('div');
    this.#wrapper.style.position = 'relative';
    this.#wrapper.style.width = '100%';
    this.#wrapper.style.height = '100%';
    this.#wrapper.style.overflow = 'hidden';
    this.#wrapper.style.userSelect = 'none';
    this.#wrapper.style.touchAction = 'none';
    this.#wrapper.tabIndex = 0;
    this.#wrapper.setAttribute('role', 'application');
    this.#wrapper.setAttribute('aria-label', 'APEX Engine interactive financial chart');

    this.#baseCanvas = document.createElement('canvas');
    this.#overlayCanvas = document.createElement('canvas');

    for (const canvas of [this.#baseCanvas, this.#overlayCanvas]) {
      canvas.style.position = 'absolute';
      canvas.style.inset = '0';
      canvas.style.display = 'block';
      canvas.style.width = '100%';
      canvas.style.height = '100%';
    }
    this.#overlayCanvas.style.pointerEvents = 'none';

    const baseCtx = this.#baseCanvas.getContext('2d', { alpha: false });
    const overlayCtx = this.#overlayCanvas.getContext('2d', { alpha: true });
    if (!baseCtx || !overlayCtx) {
      throw new Error('APEX Engine requires Canvas 2D context support.');
    }
    this.#baseCtx = baseCtx;
    this.#overlayCtx = overlayCtx;

    this.#wrapper.appendChild(this.#baseCanvas);
    this.#wrapper.appendChild(this.#overlayCanvas);
    this.#container.appendChild(this.#wrapper);
  }

  get interactiveElement(): HTMLElement {
    return this.#wrapper;
  }

  get plotDimensions(): ViewportDimensions {
    return {
      width: Math.max(1, this.#width - PRICE_AXIS_WIDTH_PX),
      height: Math.max(1, this.#height - TIME_AXIS_HEIGHT_PX - PLOT_PADDING_TOP_PX),
    };
  }

  resize(dimensions: ViewportDimensions, devicePixelRatio: number): void {
    if (this.#destroyed) return;
    const nextWidth = Math.max(1, Math.floor(dimensions.width));
    const nextHeight = Math.max(1, Math.floor(dimensions.height));
    const nextDpr = Math.max(1, Math.min(3, devicePixelRatio || 1));

    if (nextWidth === this.#width && nextHeight === this.#height && nextDpr === this.#dpr) {
      return;
    }

    this.#width = nextWidth;
    this.#height = nextHeight;
    this.#dpr = nextDpr;

    const backingW = Math.floor(this.#width * this.#dpr);
    const backingH = Math.floor(this.#height * this.#dpr);

    for (const canvas of [this.#baseCanvas, this.#overlayCanvas]) {
      canvas.width = backingW;
      canvas.height = backingH;
    }

    this.markBaseDirty();
    this.markOverlayDirty();
  }

  markBaseDirty(): void {
    if (this.#destroyed) return;
    this.#baseDirty = true;
    this.#scheduleFrame();
  }

  markOverlayDirty(): void {
    if (this.#destroyed) return;
    this.#overlayDirty = true;
    this.#scheduleFrame();
  }

  renderNow(): void {
    if (this.#destroyed) return;
    if (this.#rafId !== null) {
      cancelAnimationFrame(this.#rafId);
      this.#rafId = null;
    }
    this.#flush();
  }

  destroy(): void {
    if (this.#destroyed) return;
    this.#destroyed = true;
    if (this.#rafId !== null) {
      cancelAnimationFrame(this.#rafId);
      this.#rafId = null;
    }
    // Release GPU/backing-store memory explicitly
    this.#baseCanvas.width = 0;
    this.#baseCanvas.height = 0;
    this.#overlayCanvas.width = 0;
    this.#overlayCanvas.height = 0;
    if (this.#wrapper.parentNode === this.#container) {
      this.#container.removeChild(this.#wrapper);
    }
  }

  #scheduleFrame(): void {
    if (this.#rafId !== null || this.#destroyed) return;
    this.#rafId = requestAnimationFrame(() => {
      this.#rafId = null;
      this.#flush();
    });
  }

  getMetrics(): {
    readonly devicePixelRatio: number;
    readonly totalFrames: number;
    readonly baseFrames: number;
    readonly overlayFrames: number;
    readonly visibleBarCount: number;
    readonly lastFrameMs: number;
    readonly p50FrameMs: number;
    readonly p95FrameMs: number;
    readonly p99FrameMs: number;
  } {
    const n = this.#frameSampleCount;
    let p50 = 0;
    let p95 = 0;
    let p99 = 0;
    if (n > 0) {
      const sorted = Array.from(this.#frameTimes.subarray(0, n)).sort((a, b) => a - b);
      p50 = sorted[Math.min(n - 1, Math.floor(n * 0.5))]!;
      p95 = sorted[Math.min(n - 1, Math.floor(n * 0.95))]!;
      p99 = sorted[Math.min(n - 1, Math.floor(n * 0.99))]!;
    }
    return {
      devicePixelRatio: this.#dpr,
      totalFrames: this.#totalFrames,
      baseFrames: this.#baseFrames,
      overlayFrames: this.#overlayFrames,
      visibleBarCount: this.#lastVisibleBarCount,
      lastFrameMs: this.#lastFrameMs,
      p50FrameMs: p50,
      p95FrameMs: p95,
      p99FrameMs: p99,
    };
  }

  #flush(): void {
    if (this.#destroyed) return;
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const frame = this.#getFrameData();
    this.#lastVisibleBarCount = frame.visibleCandles.length;
    let painted = false;
    if (this.#baseDirty) {
      this.#baseDirty = false;
      this.#drawBase(frame);
      this.#baseFrames++;
      painted = true;
    }
    if (this.#overlayDirty) {
      this.#overlayDirty = false;
      this.#drawOverlay(frame);
      this.#overlayFrames++;
      painted = true;
    }
    if (painted) {
      const dt = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
      this.#lastFrameMs = dt;
      this.#totalFrames++;
      this.#frameTimes[this.#frameSampleCursor] = dt;
      this.#frameSampleCursor = (this.#frameSampleCursor + 1) % this.#frameTimes.length;
      if (this.#frameSampleCount < this.#frameTimes.length) {
        this.#frameSampleCount++;
      }
    }
  }

  #drawBase(frame: RenderFrameData): void {
    const ctx = this.#baseCtx;
    const { theme, renderMode } = frame.options;
    const w = this.#width;
    const h = this.#height;
    const plotW = Math.max(1, w - PRICE_AXIS_WIDTH_PX);
    const plotTop = PLOT_PADDING_TOP_PX;
    const plotH = Math.max(1, h - TIME_AXIS_HEIGHT_PX - plotTop);
    const plotBottom = plotTop + plotH;

    ctx.save();
    ctx.setTransform(this.#dpr, 0, 0, this.#dpr, 0, 0);

    // 1. Background
    ctx.fillStyle = theme.background;
    ctx.fillRect(0, 0, w, h);

    // Empty / loading state
    if (frame.totalBars === 0 || !frame.priceScale) {
      this.#drawAxisSeams(ctx, plotW, plotBottom, w, h);
      ctx.fillStyle = theme.textSecondary;
      ctx.font = '12px Inter, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        frame.emptyStateMessage ?? 'Waiting for market data...',
        plotW / 2,
        plotTop + plotH / 2,
      );
      ctx.restore();
      return;
    }

    const priceTicks = frame.priceScale.computePriceTicks(
      Math.max(4, Math.floor(plotH / 64)),
      frame.pricePrecision,
    );
    const timeTicks = frame.timeScale.computeTimeTicks(frame.getTimestampAt, 92);

    // 2. Gridlines (clipped to plot area)
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, plotTop, plotW, plotH);
    ctx.clip();

    ctx.strokeStyle = theme.gridColor;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 0; i < priceTicks.length; i++) {
      const y = Math.round(plotTop + priceTicks[i]!.positionPx) + 0.5;
      ctx.moveTo(0, y);
      ctx.lineTo(plotW, y);
    }
    for (let i = 0; i < timeTicks.length; i++) {
      const x = Math.round(timeTicks[i]!.positionPx) + 0.5;
      ctx.moveTo(x, plotTop);
      ctx.lineTo(x, plotBottom);
    }
    ctx.stroke();

    // 3. Data Integrity Lens gap bands (when enabled)
    if (frame.integrityLensVisible && frame.gaps.length > 0) {
      this.#drawIntegrityBands(ctx, frame, plotTop, plotH, plotW);
    }

    // 4. Subtle Volume Histogram (bottom 16% of plot if volume exists)
    this.#drawVolumeBars(ctx, frame, plotTop, plotH, plotW);

    // 5. Primary Series (Candlesticks or Line)
    if (renderMode === 'line') {
      this.#drawLineSeries(ctx, frame, plotTop);
    } else {
      this.#drawCandlesticks(ctx, frame, plotTop, plotW);
    }

    // 5b. Native SMA / EMA Indicator Overlays
    if (frame.indicators.length > 0) {
      this.#drawIndicators(ctx, frame, plotTop, plotW);
    }

    // 6. Live Price Line
    if (frame.latestCandle) {
      const liveY = Math.round(plotTop + frame.priceScale.priceToY(frame.latestCandle.close)) + 0.5;
      if (liveY >= plotTop && liveY <= plotBottom) {
        const isUp = frame.latestCandle.close >= frame.latestCandle.open;
        ctx.save();
        ctx.strokeStyle = isUp ? theme.bullColor : theme.bearColor;
        ctx.globalAlpha = 0.7;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(0, liveY);
        ctx.lineTo(plotW, liveY);
        ctx.stroke();
        ctx.restore();
      }
    }

    ctx.restore(); // end plot clip

    // 7. Axis seams & labels
    this.#drawAxisSeams(ctx, plotW, plotBottom, w, h);

    ctx.font = '11px "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = theme.textSecondary;

    // Price axis ticks
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let i = 0; i < priceTicks.length; i++) {
      const tick = priceTicks[i]!;
      const y = plotTop + tick.positionPx;
      if (y < plotTop + 8 || y > plotBottom - 8) continue;
      ctx.fillText(tick.label, w - 8, y);
    }

    // Live price badge on right axis
    if (frame.latestCandle) {
      const liveY = plotTop + frame.priceScale.priceToY(frame.latestCandle.close);
      const clampedY = Math.max(plotTop + 10, Math.min(plotBottom - 10, liveY));
      const isUp = frame.latestCandle.close >= frame.latestCandle.open;
      const badgeColor = isUp ? theme.bullColor : theme.bearColor;
      const label = frame.priceScale.formatPrice(frame.latestCandle.close, frame.pricePrecision);

      ctx.fillStyle = badgeColor;
      ctx.fillRect(plotW + 1, clampedY - 9, PRICE_AXIS_WIDTH_PX - 2, 18);
      ctx.fillStyle = '#0B0E11';
      ctx.font = '600 11px "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, w - 7, clampedY + 0.5);
    }

    // Time axis ticks
    ctx.font = '11px "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = theme.textSecondary;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = 0; i < timeTicks.length; i++) {
      const tick = timeTicks[i]!;
      if (tick.positionPx < 32 || tick.positionPx > plotW - 32) continue;
      const label = formatTimeAxisLabel(tick.timestampMs, frame.timeframe, tick.isMajor);
      ctx.fillStyle = tick.isMajor ? theme.textPrimary : theme.textSecondary;
      ctx.fillText(label, tick.positionPx, plotBottom + TIME_AXIS_HEIGHT_PX / 2 + 1);
    }

    ctx.restore();
  }

  #drawAxisSeams(
    ctx: CanvasRenderingContext2D,
    plotW: number,
    plotBottom: number,
    w: number,
    h: number,
  ): void {
    ctx.strokeStyle = '#232A35';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(plotW + 0.5, 0);
    ctx.lineTo(plotW + 0.5, h);
    ctx.moveTo(0, plotBottom + 0.5);
    ctx.lineTo(w, plotBottom + 0.5);
    ctx.stroke();
  }

  #drawIntegrityBands(
    ctx: CanvasRenderingContext2D,
    frame: RenderFrameData,
    plotTop: number,
    plotH: number,
    plotW: number,
  ): void {
    const { visibleCandles, visibleFromIndex, timeScale, options } = frame;
    if (visibleCandles.length < 2) return;

    for (let g = 0; g < frame.gaps.length; g++) {
      const gap = frame.gaps[g]!;
      // Find adjacent visible candles that straddle this gap
      for (let i = 1; i < visibleCandles.length; i++) {
        const prev = visibleCandles[i - 1]!;
        const curr = visibleCandles[i]!;
        if (prev.timestampMs < gap.range.fromMs && curr.timestampMs > gap.range.toMs) {
          const x1 = timeScale.indexToX(visibleFromIndex + i - 1);
          const x2 = timeScale.indexToX(visibleFromIndex + i);
          const bandX = Math.max(0, Math.min(x1, x2));
          const bandW = Math.max(6, Math.abs(x2 - x1));
          if (bandX > plotW || bandX + bandW < 0) break;

          ctx.save();
          if (gap.classification === 'confirmed_missing') {
            ctx.fillStyle = 'rgba(245, 158, 11, 0.14)';
            ctx.fillRect(bandX, plotTop, bandW, plotH);
            ctx.fillStyle = options.theme.warningColor;
            ctx.fillRect(bandX, plotTop, bandW, 2);
          } else if (gap.classification === 'unknown_coverage') {
            ctx.fillStyle = 'rgba(139, 148, 158, 0.08)';
            ctx.fillRect(bandX, plotTop, bandW, plotH);
            ctx.strokeStyle = 'rgba(139, 148, 158, 0.45)';
            ctx.setLineDash([3, 3]);
            ctx.beginPath();
            ctx.moveTo(bandX + bandW / 2, plotTop);
            ctx.lineTo(bandX + bandW / 2, plotTop + plotH);
            ctx.stroke();
          } else {
            ctx.fillStyle = 'rgba(90, 100, 114, 0.07)';
            ctx.fillRect(bandX, plotTop, bandW, plotH);
          }
          ctx.restore();
          break;
        }
      }
    }
  }

  #drawVolumeBars(
    ctx: CanvasRenderingContext2D,
    frame: RenderFrameData,
    plotTop: number,
    plotH: number,
    _plotW: number,
  ): void {
    const { visibleCandles, visibleFromIndex, timeScale, options } = frame;
    let maxVol = 0;
    for (let i = 0; i < visibleCandles.length; i++) {
      const v = visibleCandles[i]!.volume;
      if (v !== undefined && v > maxVol) maxVol = v;
    }
    if (maxVol <= 0) return;

    const maxVolHeight = plotH * 0.16;
    const baseBottom = plotTop + plotH;
    const spacing =
      visibleCandles.length > 1
        ? Math.abs(timeScale.indexToX(visibleFromIndex + 1) - timeScale.indexToX(visibleFromIndex))
        : 10;
    const barW = Math.max(1, Math.min(20, Math.floor(spacing * 0.65)));

    ctx.save();
    ctx.globalAlpha = 0.16;
    for (let i = 0; i < visibleCandles.length; i++) {
      const c = visibleCandles[i]!;
      if (!c.volume || c.volume <= 0) continue;
      const x = Math.round(timeScale.indexToX(visibleFromIndex + i));
      const h = (c.volume / maxVol) * maxVolHeight;
      ctx.fillStyle = c.close >= c.open ? options.theme.bullColor : options.theme.bearColor;
      ctx.fillRect(x - Math.floor(barW / 2), baseBottom - h, barW, h);
    }
    ctx.restore();
  }

  #drawCandlesticks(
    ctx: CanvasRenderingContext2D,
    frame: RenderFrameData,
    plotTop: number,
    plotW: number,
  ): void {
    const { visibleCandles, visibleFromIndex, timeScale, priceScale, options } = frame;
    if (!priceScale || visibleCandles.length === 0) return;

    const maxVisualCandles = Math.max(200, Math.floor(plotW * 0.85));
    const dec = decimateCandlesOhlc(visibleCandles, maxVisualCandles);
    const items = dec.buckets;

    const baseSpacing =
      visibleCandles.length > 1
        ? Math.abs(timeScale.indexToX(visibleFromIndex + 1) - timeScale.indexToX(visibleFromIndex))
        : 10;
    const effectiveSpacing = baseSpacing * dec.factor;
    const bodyWidth = Math.max(1, Math.min(28, Math.floor(effectiveSpacing * 0.72)));
    const halfBody = Math.floor(bodyWidth / 2);

    ctx.lineWidth = 1;

    for (let i = 0; i < items.length; i++) {
      const item = items[i]!;
      const c = item.candle;
      const xCenter = Math.round(timeScale.indexToX(visibleFromIndex + item.sliceOffset));
      const yOpen = plotTop + priceScale.priceToY(c.open);
      const yClose = plotTop + priceScale.priceToY(c.close);
      const yHigh = plotTop + priceScale.priceToY(c.high);
      const yLow = plotTop + priceScale.priceToY(c.low);

      const isBull = c.close >= c.open;
      const color = isBull ? options.theme.bullColor : options.theme.bearColor;

      // Wick
      ctx.strokeStyle = color;
      ctx.beginPath();
      ctx.moveTo(xCenter + 0.5, Math.round(yHigh));
      ctx.lineTo(xCenter + 0.5, Math.round(yLow));
      ctx.stroke();

      // Body
      const bodyTop = Math.round(Math.min(yOpen, yClose));
      const bodyBottom = Math.round(Math.max(yOpen, yClose));
      const bodyH = Math.max(1, bodyBottom - bodyTop);

      ctx.fillStyle = color;
      if (bodyWidth <= 1) {
        ctx.fillRect(xCenter, bodyTop, 1, bodyH);
      } else {
        ctx.fillRect(xCenter - halfBody, bodyTop, bodyWidth, bodyH);
      }
    }

    // Explicitly label visual OHLC aggregation when active so it is never confused with market timeframe
    if (dec.decimated) {
      const badge = `VISUAL AGG · ${dec.factor}x OHLC`;
      ctx.save();
      ctx.font = '600 10px "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace';
      const tw = ctx.measureText(badge).width + 12;
      const bx = Math.max(8, plotW - tw - 8);
      const by = plotTop + 8;
      ctx.fillStyle = 'rgba(20, 25, 34, 0.88)';
      ctx.fillRect(bx, by, tw, 18);
      ctx.strokeStyle = 'rgba(45, 212, 191, 0.45)';
      ctx.strokeRect(bx + 0.5, by + 0.5, tw - 1, 17);
      ctx.fillStyle = '#2DD4BF';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(badge, bx + 6, by + 9.5);
      ctx.restore();
    }
  }

  #drawLineSeries(ctx: CanvasRenderingContext2D, frame: RenderFrameData, plotTop: number): void {
    const { visibleCandles, visibleFromIndex, timeScale, priceScale, options } = frame;
    if (!priceScale || visibleCandles.length === 0) return;

    ctx.save();
    ctx.strokeStyle = options.theme.accentColor;
    ctx.lineWidth = 1.75;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    for (let i = 0; i < visibleCandles.length; i++) {
      const c = visibleCandles[i]!;
      const x = timeScale.indexToX(visibleFromIndex + i);
      const y = plotTop + priceScale.priceToY(c.close);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.restore();
  }

  #drawOverlay(frame: RenderFrameData): void {
    const ctx = this.#overlayCtx;
    const { theme } = frame.options;
    const w = this.#width;
    const h = this.#height;
    const plotW = Math.max(1, w - PRICE_AXIS_WIDTH_PX);
    const plotTop = PLOT_PADDING_TOP_PX;
    const plotH = Math.max(1, h - TIME_AXIS_HEIGHT_PX - plotTop);
    const plotBottom = plotTop + plotH;

    ctx.save();
    ctx.setTransform(this.#dpr, 0, 0, this.#dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    // 1. Intelligent Range Inspector selection overlay
    if (frame.rangeOverlay) {
      const xA = frame.timeScale.indexToX(frame.rangeOverlay.fromIndex);
      const xB = frame.timeScale.indexToX(frame.rangeOverlay.toIndex);
      const left = Math.max(0, Math.min(xA, xB));
      const right = Math.min(plotW, Math.max(xA, xB));
      if (right > left) {
        ctx.fillStyle = 'rgba(45, 212, 191, 0.11)';
        ctx.fillRect(left, plotTop, right - left, plotH);

        ctx.strokeStyle = theme.accentColor;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(Math.round(left) + 0.5, plotTop);
        ctx.lineTo(Math.round(left) + 0.5, plotBottom);
        ctx.moveTo(Math.round(right) + 0.5, plotTop);
        ctx.lineTo(Math.round(right) + 0.5, plotBottom);
        ctx.stroke();

        // 1b. Collision-aware contextual analytical annotations
        if (frame.showRangeAnnotations && frame.rangeAnnotations && frame.priceScale && !frame.rangeOverlay.isDragging) {
          this.#drawRangeAnnotations(ctx, frame, left, right, plotTop, plotBottom, plotW);
        }
      }
    }

    // 2. Crosshair
    const ch = frame.crosshair;
    if (ch && frame.priceScale && ch.x >= 0 && ch.x <= plotW && ch.y >= plotTop && ch.y <= plotBottom) {
      const snapX = Math.round(ch.x) + 0.5;
      const snapY = Math.round(ch.y) + 0.5;

      ctx.save();
      ctx.strokeStyle = 'rgba(230, 237, 243, 0.35)';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(snapX, plotTop);
      ctx.lineTo(snapX, plotBottom);
      ctx.moveTo(0, snapY);
      ctx.lineTo(plotW, snapY);
      ctx.stroke();
      ctx.restore();

      // Price badge on right axis
      if (ch.price !== null) {
        const label = frame.priceScale.formatPrice(ch.price, frame.pricePrecision);
        ctx.fillStyle = theme.textPrimary;
        ctx.fillRect(plotW + 1, ch.y - 9, PRICE_AXIS_WIDTH_PX - 2, 18);
        ctx.fillStyle = theme.background;
        ctx.font = '11px "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, w - 7, ch.y + 0.5);
      }

      // Time badge on bottom axis
      if (ch.timestampMs !== null) {
        const label = formatCrosshairTime(ch.timestampMs, frame.timeframe);
        ctx.font = '11px "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace';
        const textW = ctx.measureText(label).width;
        const badgeW = Math.ceil(textW + 14);
        const badgeX = Math.max(2, Math.min(plotW - badgeW - 2, ch.x - badgeW / 2));
        ctx.fillStyle = theme.textPrimary;
        ctx.fillRect(badgeX, plotBottom + 3, badgeW, TIME_AXIS_HEIGHT_PX - 6);
        ctx.fillStyle = theme.background;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, badgeX + badgeW / 2, plotBottom + TIME_AXIS_HEIGHT_PX / 2 + 0.5);
      }
    }

    ctx.restore();
  }

  #drawIndicators(
    ctx: CanvasRenderingContext2D,
    frame: RenderFrameData,
    plotTop: number,
    plotW: number,
  ): void {
    const priceScale = frame.priceScale;
    if (!priceScale) return;

    for (let s = 0; s < frame.indicators.length; s++) {
      const slice = frame.indicators[s]!;
      const { config, points } = slice;
      ctx.save();
      ctx.strokeStyle = config.color;
      ctx.lineWidth = 1.6;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      let started = false;
      for (let i = 0; i < points.length; i++) {
        const pt = points[i]!;
        if (pt.value === null) {
          started = false;
          continue;
        }
        const x = frame.timeScale.indexToX(frame.visibleFromIndex + i);
        const y = plotTop + priceScale.priceToY(pt.value);
        if (!started || pt.breaksFromPrev) {
          ctx.moveTo(x, y);
          started = true;
        } else {
          ctx.lineTo(x, y);
        }
      }
      ctx.stroke();
      ctx.restore();
    }

    // Compact indicator legend pill below top-left OHLC strip
    ctx.save();
    ctx.font = '10.5px "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textBaseline = 'middle';
    let cursorX = 12;
    const legendY = plotTop + 34;
    for (let s = 0; s < frame.indicators.length; s++) {
      const slice = frame.indicators[s]!;
      const name = slice.config.label ?? `${slice.config.type.toUpperCase()}(${slice.config.period})`;
      const valStr =
        slice.latestValue !== null ? slice.latestValue.toFixed(frame.pricePrecision) : 'warm-up';
      const text = `${name} ${valStr}`;
      const pillW = Math.ceil(ctx.measureText(text).width + 14);
      if (cursorX + pillW > plotW - 8) break;

      ctx.fillStyle = frame.options.theme.background;
      ctx.globalAlpha = 0.86;
      ctx.fillRect(cursorX, legendY - 9, pillW, 18);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = slice.config.color;
      ctx.lineWidth = 1;
      ctx.strokeRect(cursorX + 0.5, legendY - 8.5, pillW - 1, 17);
      ctx.fillStyle = slice.config.color;
      ctx.textAlign = 'left';
      ctx.fillText(text, cursorX + 7, legendY + 0.5);
      cursorX += pillW + 6;
    }
    ctx.restore();
  }

  #drawRangeAnnotations(
    ctx: CanvasRenderingContext2D,
    frame: RenderFrameData,
    left: number,
    right: number,
    plotTop: number,
    plotBottom: number,
    plotW: number,
  ): void {
    const ann = frame.rangeAnnotations;
    const priceScale = frame.priceScale;
    if (!ann || !priceScale) return;

    const { theme } = frame.options;
    const prec = frame.pricePrecision;
    const hl = frame.highlightedMetric;

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, plotTop, plotW, plotBottom - plotTop);
    ctx.clip();

    const placed: Array<{ x: number; y: number; w: number; h: number }> = [];
    const placePill = (
      anchorX: number,
      preferredY: number,
      text: string,
      borderColor: string,
      textColor: string,
      emphasized: boolean,
    ): { x: number; y: number; w: number; h: number } => {
      ctx.font = emphasized
        ? 'bold 10.5px "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace'
        : '10px "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace';
      const w = Math.ceil(ctx.measureText(text).width + 12);
      const h = 18;
      const x = Math.max(4, Math.min(plotW - w - 4, Math.round(anchorX - w / 2)));
      let y = Math.max(plotTop + 4, Math.min(plotBottom - h - 4, Math.round(preferredY)));

      // Collision-aware vertical shifting
      for (let attempt = 0; attempt < 8; attempt++) {
        const collides = placed.some(
          (r) => !(x + w + 3 < r.x || x > r.x + r.w + 3 || y + h + 2 < r.y || y > r.y + r.h + 2),
        );
        if (!collides) break;
        const delta = (attempt % 2 === 0 ? 1 : -1) * Math.ceil((attempt + 1) / 2) * (h + 4);
        const cand = preferredY + delta;
        if (cand >= plotTop + 4 && cand <= plotBottom - h - 4) {
          y = Math.round(cand);
        }
      }

      placed.push({ x, y, w, h });
      ctx.save();
      ctx.fillStyle = theme.background;
      ctx.globalAlpha = emphasized ? 0.96 : 0.88;
      ctx.fillRect(x, y, w, h);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = borderColor;
      ctx.lineWidth = emphasized ? 1.8 : 1;
      ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
      ctx.fillStyle = textColor;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, x + w / 2, y + h / 2 + 0.5);
      ctx.restore();
      return { x, y, w, h };
    };

    const drawDot = (x: number, y: number, color: string, radius: number): void => {
      if (x < -10 || x > plotW + 10 || y < plotTop - 10 || y > plotBottom + 10) return;
      ctx.save();
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = theme.background;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.restore();
    };

    // 1. Top Return + Warning summary badge centered in the selected window
    if (ann.returnPct !== null) {
      const sign = ann.returnPct >= 0 ? '+' : '';
      const warnSuffix = ann.warningCount > 0 ? ` · !${ann.warningCount}` : '';
      const retLabel = `${sign}${ann.returnPct.toFixed(2)}%${warnSuffix}`;
      const retColor = ann.returnPct >= 0 ? theme.bullColor : theme.bearColor;
      placePill(
        (left + right) / 2,
        plotTop + 6,
        retLabel,
        ann.warningCount > 0 && hl !== 'return' ? theme.warningColor : retColor,
        retColor,
        hl === 'return',
      );
    }

    // 2. Max Drawdown peak-to-trough connector (exact analytics high->low basis)
    if (
      ann.drawdownPct !== null &&
      ann.drawdownPct < 0 &&
      ann.drawdownPeakIndex !== null &&
      ann.drawdownPeakPrice !== null &&
      ann.drawdownTroughIndex !== null &&
      ann.drawdownTroughPrice !== null
    ) {
      const px = frame.timeScale.indexToX(ann.drawdownPeakIndex);
      const py = plotTop + priceScale.priceToY(ann.drawdownPeakPrice);
      const tx = frame.timeScale.indexToX(ann.drawdownTroughIndex);
      const ty = plotTop + priceScale.priceToY(ann.drawdownTroughPrice);
      const ddEmph = hl === 'drawdown';

      ctx.save();
      ctx.strokeStyle = theme.bearColor;
      ctx.lineWidth = ddEmph ? 2.2 : 1.3;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(tx, ty);
      ctx.stroke();
      ctx.restore();

      drawDot(px, py, theme.bearColor, ddEmph ? 4.5 : 3.2);
      drawDot(tx, ty, theme.bearColor, ddEmph ? 4.5 : 3.2);
      placePill(
        (px + tx) / 2,
        (py + ty) / 2 - 9,
        `DD ${ann.drawdownPct.toFixed(2)}%`,
        theme.bearColor,
        theme.bearColor,
        ddEmph,
      );
    }

    // 3. Period High & Low markers
    if (ann.highIndex !== null && ann.highPrice !== null) {
      const hx = frame.timeScale.indexToX(ann.highIndex);
      const hy = plotTop + priceScale.priceToY(ann.highPrice);
      drawDot(hx, hy, theme.bullColor, hl === 'high' ? 4.5 : 3.2);
      placePill(hx, hy - 24, `High ${ann.highPrice.toFixed(prec)}`, theme.bullColor, theme.bullColor, hl === 'high');
    }
    if (ann.lowIndex !== null && ann.lowPrice !== null) {
      const lx = frame.timeScale.indexToX(ann.lowIndex);
      const ly = plotTop + priceScale.priceToY(ann.lowPrice);
      drawDot(lx, ly, theme.bearColor, hl === 'low' ? 4.5 : 3.2);
      placePill(lx, ly + 8, `Low ${ann.lowPrice.toFixed(prec)}`, theme.bearColor, theme.bearColor, hl === 'low');
    }

    // 4. Start (Open) & End (Close) markers
    const sx = frame.timeScale.indexToX(ann.startIndex);
    const sy = plotTop + priceScale.priceToY(ann.startOpen);
    const ex = frame.timeScale.indexToX(ann.endIndex);
    const ey = plotTop + priceScale.priceToY(ann.endClose);
    drawDot(sx, sy, theme.accentColor, hl === 'return' ? 4.5 : 3.2);
    drawDot(ex, ey, theme.accentColor, hl === 'return' ? 4.5 : 3.2);
    if (right - left >= 110) {
      placePill(sx, sy - 22, `Start ${ann.startOpen.toFixed(prec)}`, theme.accentColor, theme.textPrimary, hl === 'return');
      placePill(ex, ey - 22, `End ${ann.endClose.toFixed(prec)}`, theme.accentColor, theme.textPrimary, hl === 'return');
    }

    ctx.restore();
  }

  /**
   * Composites base + overlay Canvas layers with a crisp metadata footer into a PNG data URL.
   */
  compositeToPngDataUrl(footerText: string, backgroundColor: string, textColor: string): string | null {
    if (this.#width <= 0 || this.#height <= 0) return null;
    const footerH = 30;
    const out = document.createElement('canvas');
    out.width = Math.round(this.#width * this.#dpr);
    out.height = Math.round((this.#height + footerH) * this.#dpr);
    const ctx = out.getContext('2d');
    if (!ctx) return null;

    ctx.fillStyle = backgroundColor;
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.drawImage(this.#baseCanvas, 0, 0);
    ctx.drawImage(this.#overlayCanvas, 0, 0);

    ctx.save();
    ctx.scale(this.#dpr, this.#dpr);
    ctx.fillStyle = backgroundColor;
    ctx.fillRect(0, this.#height, this.#width, footerH);
    ctx.strokeStyle = 'rgba(128, 144, 164, 0.28)';
    ctx.beginPath();
    ctx.moveTo(0, this.#height + 0.5);
    ctx.lineTo(this.#width, this.#height + 0.5);
    ctx.stroke();
    ctx.fillStyle = textColor;
    ctx.font = '11px "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(footerText, 12, this.#height + footerH / 2);
    ctx.restore();

    return out.toDataURL('image/png');
  }
}

export type { TimeRange };
