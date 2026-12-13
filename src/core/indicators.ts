import { TIMEFRAME_MS } from './contracts/time.ts';
import type { Candle } from './contracts/market.ts';
import type { EpochMs, Timeframe } from './contracts/time.ts';

export type IndicatorType = 'sma' | 'ema';

export interface IndicatorConfig {
  readonly id: string;
  readonly type: IndicatorType;
  readonly period: number;
  readonly color: string;
  readonly label?: string;
}

export interface IndicatorPoint {
  readonly timestampMs: EpochMs;
  /** `null` during the explicit warm-up window (indices `< period - 1`). */
  readonly value: number | null;
  /** True when the gap from the previous bar exceeds 1.5× timeframe interval (line should break rather than interpolate across missing bars). */
  readonly breaksFromPrev: boolean;
}

export interface IndicatorSeries {
  readonly config: IndicatorConfig;
  readonly points: readonly IndicatorPoint[];
  readonly warmupBars: number;
  readonly methodology: string;
}

export const SMA_METHODOLOGY =
  'Simple Moving Average (SMA): arithmetic mean of closing prices over the last N observed bars; returns null for the first N-1 warm-up bars.' as const;

export const EMA_METHODOLOGY =
  'Exponential Moving Average (EMA): seeded at bar index N-1 with the N-bar SMA of closing prices, then updated recursively via EMA[i] = close[i] * k + EMA[i-1] * (1 - k) with smoothing factor k = 2 / (N + 1); returns null for the first N-1 warm-up bars.' as const;

function normalizePeriod(period: number): number {
  if (!Number.isFinite(period) || !Number.isInteger(period) || period < 1 || period > 500) {
    throw new RangeError(`Indicator period must be an integer between 1 and 500 (received ${String(period)}).`);
  }
  return period;
}

/**
 * Pure zero-DOM Simple Moving Average (SMA) over closing prices.
 * O(n) rolling sum with explicit null warm-up for indices < period - 1.
 */
export function computeSma(
  candles: readonly Candle[],
  period: number,
  timeframe?: Timeframe,
): readonly IndicatorPoint[] {
  const n = normalizePeriod(period);
  const gapThresholdMs = timeframe ? TIMEFRAME_MS[timeframe] * 1.5 : Infinity;
  const out: IndicatorPoint[] = new Array<IndicatorPoint>(candles.length);
  let rollingSum = 0;

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i]!;
    rollingSum += c.close;
    if (i >= n) {
      rollingSum -= candles[i - n]!.close;
    }
    const breaksFromPrev =
      i > 0 && c.timestampMs - candles[i - 1]!.timestampMs > gapThresholdMs;
    out[i] = {
      timestampMs: c.timestampMs,
      value: i >= n - 1 ? rollingSum / n : null,
      breaksFromPrev,
    };
  }
  return out;
}

/**
 * Pure zero-DOM Exponential Moving Average (EMA) over closing prices.
 * Seeded at index `period - 1` using the exact N-bar SMA of closes[0..period-1],
 * then updated with k = 2 / (period + 1). Explicit null warm-up for indices < period - 1.
 */
export function computeEma(
  candles: readonly Candle[],
  period: number,
  timeframe?: Timeframe,
): readonly IndicatorPoint[] {
  const n = normalizePeriod(period);
  const gapThresholdMs = timeframe ? TIMEFRAME_MS[timeframe] * 1.5 : Infinity;
  const k = 2 / (n + 1);
  const out: IndicatorPoint[] = new Array<IndicatorPoint>(candles.length);

  let seedSum = 0;
  let prevEma: number | null = null;

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i]!;
    const breaksFromPrev =
      i > 0 && c.timestampMs - candles[i - 1]!.timestampMs > gapThresholdMs;

    if (i < n - 1) {
      seedSum += c.close;
      out[i] = { timestampMs: c.timestampMs, value: null, breaksFromPrev };
    } else if (i === n - 1) {
      seedSum += c.close;
      prevEma = seedSum / n;
      out[i] = { timestampMs: c.timestampMs, value: prevEma, breaksFromPrev };
    } else {
      prevEma = c.close * k + prevEma! * (1 - k);
      out[i] = { timestampMs: c.timestampMs, value: prevEma, breaksFromPrev };
    }
  }
  return out;
}

export function computeIndicatorSeries(
  candles: readonly Candle[],
  config: IndicatorConfig,
  timeframe?: Timeframe,
): IndicatorSeries {
  const n = normalizePeriod(config.period);
  const points =
    config.type === 'sma'
      ? computeSma(candles, n, timeframe)
      : computeEma(candles, n, timeframe);
  return {
    config,
    points,
    warmupBars: n - 1,
    methodology: config.type === 'sma' ? SMA_METHODOLOGY : EMA_METHODOLOGY,
  };
}
