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
