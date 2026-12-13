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
  RangeAnalysisResult,
  SeriesDescriptor,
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
export interface ApexChartHandle {
  setSeries(descriptor: SeriesDescriptor): void;
  setHistory(candles: readonly Candle[], options?: HistoryLoadOptions): HistoryLoadReceipt;
  pushUpdate(event: MarketUpdateEvent): UpdateReceipt;
  setTimeframe(timeframe: Timeframe): void;
  setVisibleRange(range: TimeRange): void;
  getVisibleRange(): VisibleRange | null;
  resize(width?: number, height?: number): void;
  subscribe<K extends ChartEventType>(event: K, listener: ChartEventListener<K>): Unsubscribe;
  getRangeAnalysis(range: TimeRange): RangeAnalysisResult;
  getDataQuality(range?: TimeRange): DataQualityReport;
  setConnectionState(state: FeedConnectionState): void;
  destroy(): void;
}
