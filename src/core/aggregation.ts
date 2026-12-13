import type { Candle, Timeframe } from './contracts/index.ts';
import { alignTimestampToTimeframe } from './validation.ts';

/**
 * Pure deterministic OHLCV aggregation from sorted ascending candles
 * into a target timeframe bucket.
 */
export function aggregateCandles(
  candles: readonly Candle[],
  targetTimeframe: Timeframe,
): Candle[] {
  if (candles.length === 0) {
    return [];
  }

  const aggregated: Candle[] = [];
  let bucketOpenMs = -1;
  let open = 0;
  let high = -Infinity;
  let low = Infinity;
  let close = 0;
  let volumeSum = 0;
  let hasVolume = false;

  for (let i = 0; i < candles.length; i++) {
    const bar = candles[i]!;
    const alignedMs = alignTimestampToTimeframe(bar.timestampMs, targetTimeframe);

    if (bucketOpenMs === -1) {
      bucketOpenMs = alignedMs;
      open = bar.open;
      high = bar.high;
      low = bar.low;
      close = bar.close;
      if (bar.volume !== undefined) {
        volumeSum = bar.volume;
        hasVolume = true;
      } else {
        volumeSum = 0;
        hasVolume = false;
      }
      continue;
    }

    if (alignedMs === bucketOpenMs) {
      if (bar.high > high) high = bar.high;
      if (bar.low < low) low = bar.low;
      close = bar.close;
      if (bar.volume !== undefined) {
        volumeSum += bar.volume;
        hasVolume = true;
      }
    } else {
      aggregated.push(
        hasVolume
          ? { timestampMs: bucketOpenMs, open, high, low, close, volume: volumeSum }
          : { timestampMs: bucketOpenMs, open, high, low, close },
      );

      bucketOpenMs = alignedMs;
      open = bar.open;
      high = bar.high;
      low = bar.low;
      close = bar.close;
      if (bar.volume !== undefined) {
        volumeSum = bar.volume;
        hasVolume = true;
      } else {
        volumeSum = 0;
        hasVolume = false;
      }
    }
  }

  if (bucketOpenMs !== -1) {
    aggregated.push(
      hasVolume
        ? { timestampMs: bucketOpenMs, open, high, low, close, volume: volumeSum }
        : { timestampMs: bucketOpenMs, open, high, low, close },
    );
  }

  return aggregated;
}

export interface DecimatedCandleBucket {
  /** Logical offset within the input slice (midpoint of merged bars). */
  readonly sliceOffset: number;
  readonly candle: Candle;
  readonly mergedCount: number;
}

export interface OhlcDecimationResult {
  readonly buckets: readonly DecimatedCandleBucket[];
  readonly factor: number;
  readonly decimated: boolean;
}

/**
 * Pure OHLC-preserving viewport decimation for dense zoomed-out datasets.
 * Preserves exact first open, highest high, lowest low, last close, and total volume —
 * NEVER averages prices so wicks and extremes are never hidden.
 * Used strictly for visual rendering; analytics always operate on full underlying bars.
 */
export function decimateCandlesOhlc(
  candles: readonly Candle[],
  maxBuckets: number,
): OhlcDecimationResult {
  const n = candles.length;
  const target = Math.max(1, Math.floor(maxBuckets));
  if (n === 0) {
    return { buckets: [], factor: 1, decimated: false };
  }
  if (n <= target) {
    const pass: DecimatedCandleBucket[] = new Array(n);
    for (let i = 0; i < n; i++) {
      pass[i] = { sliceOffset: i, candle: candles[i]!, mergedCount: 1 };
    }
    return { buckets: pass, factor: 1, decimated: false };
  }

  const factor = Math.ceil(n / target);
  const buckets: DecimatedCandleBucket[] = [];

  for (let start = 0; start < n; start += factor) {
    const end = Math.min(n, start + factor);
    const first = candles[start]!;
    const last = candles[end - 1]!;
    let high = first.high;
    let low = first.low;
    let volumeSum = 0;
    let hasVolume = false;

    for (let i = start; i < end; i++) {
      const b = candles[i]!;
      if (b.high > high) high = b.high;
      if (b.low < low) low = b.low;
      if (b.volume !== undefined) {
        volumeSum += b.volume;
        hasVolume = true;
      }
    }

    const merged: Candle = hasVolume
      ? {
          timestampMs: first.timestampMs,
          open: first.open,
          high,
          low,
          close: last.close,
          volume: volumeSum,
        }
      : {
          timestampMs: first.timestampMs,
          open: first.open,
          high,
          low,
          close: last.close,
        };

    buckets.push({
      sliceOffset: (start + (end - 1)) / 2,
      candle: merged,
      mergedCount: end - start,
    });
  }

  return { buckets, factor, decimated: true };
}
