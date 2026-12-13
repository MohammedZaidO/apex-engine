/**
 * Canonical timestamp in UTC Unix epoch milliseconds.
 * For OHLCV candles, represents the inclusive bar-open timestamp:
 * [timestampMs, timestampMs + TIMEFRAME_MS[timeframe]).
 */
export type EpochMs = number;

export type Timeframe = '1s' | '5s' | '15s' | '30s' | '1m' | '5m' | '15m' | '30m' | '1h' | '4h' | '1d';

export const TIMEFRAME_MS: Readonly<Record<Timeframe, number>> = {
  '1s': 1_000,
  '5s': 5_000,
  '15s': 15_000,
  '30s': 30_000,
  '1m': 60_000,
  '5m': 300_000,
  '15m': 900_000,
  '30m': 1_800_000,
  '1h': 3_600_000,
  '4h': 14_400_000,
  '1d': 86_400_000,
};

export interface TimeRange {
  readonly fromMs: EpochMs;
  readonly toMs: EpochMs;
}

/**
 * Optional trading session window in UTC minutes from midnight [0, 1440].
 * Days of week use JS UTC convention: 0 = Sunday .. 6 = Saturday.
 */
export interface SessionWindow {
  readonly dayOfWeekUtc: 0 | 1 | 2 | 3 | 4 | 5 | 6;
  readonly openMinuteUtc: number;
  readonly closeMinuteUtc: number;
}

/**
 * Optional schedule metadata used by the Data Integrity Lens to distinguish
 * expected market closures from confirmed missing intervals.
 * When omitted, gaps without observed feed outages are classified as unknown_coverage.
 */
export interface MarketCalendarHint {
  readonly continuous24x7: boolean;
  readonly sessions?: readonly SessionWindow[];
  readonly knownClosures?: readonly TimeRange[];
}
