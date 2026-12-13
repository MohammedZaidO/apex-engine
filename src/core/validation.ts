import type { Candle, EpochMs, TickEvent, TimeRange, Timeframe } from './contracts/index.ts';
import { TIMEFRAME_MS } from './contracts/index.ts';

export interface ValidationResult {
  readonly valid: boolean;
  readonly reason?: string;
}

export function isValidEpochMs(value: unknown): value is EpochMs {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export function isValidTimeframe(value: unknown): value is Timeframe {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(TIMEFRAME_MS, value);
}

export function validateTimeRange(range: TimeRange): ValidationResult {
  if (!isValidEpochMs(range.fromMs) || !isValidEpochMs(range.toMs)) {
    return { valid: false, reason: 'Range timestamps must be non-negative safe integers (UTC epoch ms).' };
  }
  if (range.fromMs > range.toMs) {
    return { valid: false, reason: 'Range fromMs must be less than or equal to toMs.' };
  }
  return { valid: true };
}

export function validateCandle(candle: Candle): ValidationResult {
  if (!isValidEpochMs(candle.timestampMs)) {
    return { valid: false, reason: 'Candle timestampMs must be a non-negative safe integer.' };
  }
  const { open, high, low, close, volume } = candle;
  if (
    !Number.isFinite(open) ||
    !Number.isFinite(high) ||
    !Number.isFinite(low) ||
    !Number.isFinite(close)
  ) {
    return { valid: false, reason: 'Candle OHLC prices must be finite numbers.' };
  }
  if (high < Math.max(open, close)) {
    return { valid: false, reason: 'Candle high must be >= max(open, close).' };
  }
  if (low > Math.min(open, close)) {
    return { valid: false, reason: 'Candle low must be <= min(open, close).' };
  }
  if (volume !== undefined && (!Number.isFinite(volume) || volume < 0)) {
    return { valid: false, reason: 'Candle volume must be a finite non-negative number when provided.' };
  }
  return { valid: true };
}

export function validateTickEvent(tick: TickEvent): ValidationResult {
  if (!tick.symbol.trim()) {
    return { valid: false, reason: 'Tick symbol must be non-empty.' };
  }
  if (!isValidEpochMs(tick.timestampMs)) {
    return { valid: false, reason: 'Tick timestampMs must be a non-negative safe integer.' };
  }
  if (!Number.isFinite(tick.price) || tick.price < 0) {
    return { valid: false, reason: 'Tick price must be a finite non-negative number.' };
  }
  if (tick.size !== undefined && (!Number.isFinite(tick.size) || tick.size < 0)) {
    return { valid: false, reason: 'Tick size must be a finite non-negative number when provided.' };
  }
  return { valid: true };
}

export function alignTimestampToTimeframe(timestampMs: EpochMs, timeframe: Timeframe): EpochMs {
  const intervalMs = TIMEFRAME_MS[timeframe];
  return Math.floor(timestampMs / intervalMs) * intervalMs;
}
