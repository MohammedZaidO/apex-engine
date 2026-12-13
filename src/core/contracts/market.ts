import type { EpochMs, MarketCalendarHint, Timeframe } from './time.ts';

export type SeriesId = string;

export type AssetClass = 'equity' | 'forex' | 'crypto' | 'commodity' | 'index' | 'other';

export interface SeriesDescriptor {
  readonly id: SeriesId;
  readonly symbol: string;
  readonly exchange?: string;
  readonly currency?: string;
  readonly assetClass?: AssetClass;
  readonly pricePrecision?: number;
  readonly calendar?: MarketCalendarHint;
}

/**
 * Canonical OHLCV bar.
 * Invariants:
 * - timestampMs is a non-negative safe integer (UTC epoch ms, bar open time).
 * - open, high, low, close are finite numbers.
 * - high >= Math.max(open, close) and low <= Math.min(open, close).
 * - volume (when present) is finite and >= 0.
 */
export interface Candle {
  readonly timestampMs: EpochMs;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly volume?: number;
}

export interface TickEvent {
  readonly kind: 'tick';
  readonly symbol: string;
  readonly timestampMs: EpochMs;
  readonly price: number;
  readonly size?: number;
  readonly sequenceId?: string | number;
  readonly receivedAtMs?: EpochMs;
}

export interface CandleUpdateEvent {
  readonly kind: 'candle' | 'correction';
  readonly symbol: string;
  readonly timeframe: Timeframe;
  readonly candle: Candle;
  readonly revision?: number;
  readonly sequenceId?: string | number;
  readonly receivedAtMs?: EpochMs;
}

export type MarketUpdateEvent = TickEvent | CandleUpdateEvent;

export type HistoryLoadMode = 'replace' | 'prepend';

export interface HistoryLoadOptions {
  readonly mode?: HistoryLoadMode;
  readonly preserveVisibleRange?: boolean;
  readonly timeframe?: Timeframe;
}

export interface HistoryLoadReceipt {
  readonly acceptedCount: number;
  readonly rejectedCount: number;
  readonly duplicateCount: number;
  readonly totalCount: number;
}

export type UpdateStatus = 'accepted' | 'duplicate' | 'out_of_order' | 'corrected' | 'rejected';

export interface UpdateReceipt {
  readonly status: UpdateStatus;
  readonly timestampMs: EpochMs;
  readonly reason?: string;
}

export interface SeriesSnapshot {
  readonly descriptor: SeriesDescriptor;
  readonly timeframe: Timeframe;
  readonly barCount: number;
  readonly firstTimestampMs: EpochMs | null;
  readonly lastTimestampMs: EpochMs | null;
}
