import type {
  Candle,
  FeedConnectionState,
  MarketUpdateEvent,
  TimeRange,
  Timeframe,
} from '../core/index.ts';

/**
 * Transport-agnostic market feed adapter contract.
 * Official Twelve Data REST/WebSocket protocol will be implemented
 * in a later batch once the official specification is provided.
 */
export interface MarketFeedAdapter {
  fetchHistory(params: {
    readonly symbol: string;
    readonly timeframe: Timeframe;
    readonly range?: TimeRange;
    readonly limit?: number;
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
