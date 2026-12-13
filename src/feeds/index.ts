import type {
  Candle,
  FeedConnectionState,
  MarketUpdateEvent,
  TimeRange,
  Timeframe,
} from '../core/index.ts';

/**
 * Transport-agnostic market feed adapter contract.
 * Official Twelve Data REST/WebSocket protocol will be wired when credentials
 * and official endpoint specifications are configured.
 */
export interface MarketFeedAdapter {
  fetchHistory(params: {
    readonly symbol: string;
    readonly timeframe: Timeframe;
    readonly range?: TimeRange;
    readonly limit?: number;
    readonly signal?: AbortSignal;
  }): Promise<readonly Candle[]>;

  subscribe(
    symbol: string,
    timeframe: Timeframe,
    handlers: {
      readonly onUpdate: (event: MarketUpdateEvent) => void;
      readonly onConnectionStateChange: (state: FeedConnectionState) => void;
      readonly onError?: (error: Error) => void;
    },
  ): () => void;

  disconnect(): void;
}

export {
  SYNTHETIC_INSTRUMENTS,
  SyntheticMarketFeed,
  generateSyntheticHistory,
} from './synthetic-feed.ts';
export type { SyntheticInstrument, SyntheticStreamHandlers } from './synthetic-feed.ts';
export { MarketFeedManager, computeBackoffDelayMs } from './feed-manager.ts';
export type { FeedManagerConfig, FeedManagerDiagnostics } from './feed-manager.ts';
export { SyntheticFaultAdapter } from './fault-simulator.ts';
export { MarketReplayController } from './replay-controller.ts';
export type { ReplayFaultScenario, ReplaySpeed, ReplayState } from './replay-controller.ts';
export {
  TwelveDataAdapter,
  TWELVE_DATA_SUPPORTED_TIMEFRAMES,
  normalizeTwelveDataCandles,
  parseTwelveDataPriceEvent,
} from './twelve-data-adapter.ts';
export type { TwelveDataAdapterOptions, TwelveDataLiveMetadata } from './twelve-data-adapter.ts';
