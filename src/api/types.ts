import type {
  Base100Point,
  Candle,
  CandleProvenanceRecord,
  ChartOptions,
  DataQualityEvent,
  DataQualityReport,
  EpochMs,
  FeedConnectionState,
  HistoryLoadOptions,
  HistoryLoadReceipt,
  IndicatorConfig,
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

export interface CrosshairPayload {
  readonly timestampMs: EpochMs | null;
  readonly price: number | null;
  readonly candle: Candle | null;
}

export interface ChartEventMap {
  readonly visibleRangeChange: VisibleRange | null;
  readonly crosshairMove: CrosshairPayload;
  readonly dataQualityEvent: DataQualityEvent;
  readonly rangeSelected: RangeAnalysisResult | null;
  readonly connectionStateChange: FeedConnectionState;
  readonly error: Error;
}

export type ChartEventType = keyof ChartEventMap;

export type ChartEventListener<K extends ChartEventType> = (payload: ChartEventMap[K]) => void;

export type Unsubscribe = () => void;

export interface DeepPartialChartOptions {
  readonly timeframe?: ChartOptions['timeframe'];
  readonly renderMode?: ChartOptions['renderMode'];
  readonly theme?: Partial<ChartOptions['theme']>;
  readonly scale?: Partial<ChartOptions['scale']>;
  readonly integrity?: Partial<ChartOptions['integrity']>;
}

/**
 * Framework-agnostic public handle returned by createChart().
 * Raw series data is kept private inside the instance and never attached
 * to global variables or DOM nodes.
 */
export interface ChartDiagnostics {
  readonly totalBarCount: number;
  readonly visibleBarCount: number;
  readonly devicePixelRatio: number;
  readonly totalFrames: number;
  readonly baseFrames: number;
  readonly overlayFrames: number;
  readonly lastFrameMs: number;
  readonly p50FrameMs: number;
  readonly p95FrameMs: number;
  readonly p99FrameMs: number;
  readonly lastIngestionMs: number;
}

export interface AnalysisContextOptions {
  readonly sourceMode?: string;
  readonly exchange?: string | null;
  readonly compareWithRangeA?: TimeRange | null;
  readonly focusedCandleTimestampMs?: EpochMs | null;
}

/**
 * Deterministic, serializable analytical context payload for developers and AI agents.
 * Contains structured summaries & metrics only (never dumps unrestricted raw licensed tick streams).
 */
export interface AnalysisContextSnapshot {
  readonly schemaVersion: '1.0.0';
  readonly generatedAtMs: EpochMs;
  readonly source: {
    readonly mode: string;
    readonly symbol: string;
    readonly exchange: string | null;
    readonly timeframe: Timeframe;
    readonly connectionState: FeedConnectionState;
  };
  readonly ranges: {
    readonly visible: VisibleRange | null;
    readonly selected: TimeRange | null;
  };
  readonly candleSummary: {
    readonly totalStoredBars: number;
    readonly firstTimestampMs: EpochMs | null;
    readonly lastTimestampMs: EpochMs | null;
    readonly latestClose: number | null;
  };
  readonly rangeAnalysis: RangeAnalysisResult | null;
  readonly comparativeAnalysis: RangeComparisonResult | null;
  readonly dataQuality: DataQualityReport;
  readonly provenanceSummary: CandleProvenanceRecord | null;
  readonly units: {
    readonly prices: string;
    readonly returns: 'percent';
    readonly comparisonDeltas: 'percentage_points_and_absolute';
    readonly timestamps: 'utc_epoch_ms';
  };
  readonly methodology: string;
  readonly limitations: readonly string[];
}

export type HighlightedAnnotationMetric = 'return' | 'drawdown' | 'high' | 'low' | null;

export interface ExportPngOptions {
  /** Explicit data-mode label rendered in the export footer (e.g. "SIMULATED STREAM", "SIMULATED REPLAY"). */
  readonly dataModeLabel?: string;
  /** Must remain false for licensed live feeds unless provider redistribution is explicitly authorized. */
  readonly isLiveLicensedFeed?: boolean;
  readonly allowLicensedLiveExport?: boolean;
}

export interface ChartSyncOptions {
  readonly syncTimeRange?: boolean;
  readonly syncCrosshair?: boolean;
}

export interface ChartSyncController {
  isEnabled(): boolean;
  setEnabled(enabled: boolean): void;
  destroy(): void;
}

export interface ApexChartHandle {
  setSeries(descriptor: SeriesDescriptor): void;
  setHistory(candles: readonly Candle[], options?: HistoryLoadOptions): HistoryLoadReceipt;
  pushUpdate(event: MarketUpdateEvent): UpdateReceipt;
  setTimeframe(timeframe: Timeframe): void;
  setRenderMode(mode: SeriesRenderMode): void;
  setPriceScaleMode(mode: PriceScaleMode): void;
  setAutoScalePrice(enabled: boolean): void;
  setVisibleRange(range: TimeRange): void;
  getVisibleRange(): VisibleRange | null;
  jumpToLive(): void;
  isAtLiveEdge(): boolean;
  setIntegrityLensVisible(visible: boolean): void;
  setRangeSelectionMode(enabled: boolean): void;
  setSelectedRange(range: TimeRange | null): RangeAnalysisResult | null;
  getSelectedRange(): TimeRange | null;
  setRangeAnnotationsVisible(visible: boolean): void;
  setHighlightedMetric(metric: HighlightedAnnotationMetric): void;
  addIndicator(config: Omit<IndicatorConfig, 'id'> & { readonly id?: string }): string;
  removeIndicator(id: string): boolean;
  getIndicators(): readonly IndicatorConfig[];
  clearIndicators(): void;
  setExternalCrosshair(timestampMs: EpochMs | null): void;
  exportPng(options?: ExportPngOptions): string | null;
  setEmptyStateMessage(message: string | null): void;
  setTheme(theme: Partial<ChartOptions['theme']>): void;
  resize(width?: number, height?: number): void;
  subscribe<K extends ChartEventType>(event: K, listener: ChartEventListener<K>): Unsubscribe;
  getRangeAnalysis(range: TimeRange): RangeAnalysisResult;
  compareRanges(rangeA: TimeRange, rangeB: TimeRange): RangeComparisonResult;
  getBase100RangeSeries(range: TimeRange): readonly Base100Point[];
  getCandleProvenance(
    timestampMs: EpochMs,
    meta?: { readonly exchange?: string | null; readonly sourceMode?: string },
  ): CandleProvenanceRecord;
  getAnalysisContext(options?: AnalysisContextOptions): AnalysisContextSnapshot;
  getDataQuality(range?: TimeRange): DataQualityReport;
  getDiagnostics(): ChartDiagnostics;
  setConnectionState(state: FeedConnectionState): void;
  destroy(): void;
}
