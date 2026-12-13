import type {
  Candle,
  ChartOptions,
  DataQualityEvent,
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
  setEmptyStateMessage(message: string | null): void;
  resize(width?: number, height?: number): void;
  subscribe<K extends ChartEventType>(event: K, listener: ChartEventListener<K>): Unsubscribe;
  getRangeAnalysis(range: TimeRange): RangeAnalysisResult;
  compareRanges(rangeA: TimeRange, rangeB: TimeRange): RangeComparisonResult;
  getDataQuality(range?: TimeRange): DataQualityReport;
  getDiagnostics(): ChartDiagnostics;
  setConnectionState(state: FeedConnectionState): void;
  destroy(): void;
}
