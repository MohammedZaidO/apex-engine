import { describe, expect, it } from 'vitest';
import { decimateCandlesOhlc } from '../../src/core/aggregation.ts';
import type { Candle } from '../../src/core/contracts/index.ts';

describe('Sub-batch 10C — OHLC-Preserving Viewport Decimation', () => {
  it('passes candles through untouched when below maxBuckets', () => {
    const bars: Candle[] = [
      { timestampMs: 1_000, open: 10, high: 12, low: 9, close: 11, volume: 5 },
      { timestampMs: 2_000, open: 11, high: 14, low: 10, close: 13, volume: 7 },
    ];
    const res = decimateCandlesOhlc(bars, 100);
    expect(res.decimated).toBe(false);
    expect(res.factor).toBe(1);
    expect(res.buckets).toHaveLength(2);
    expect(res.buckets[0]!.candle).toEqual(bars[0]);
  });

  it('preserves exact first open, extreme high, extreme low, last close, and total volume when decimating dense slices', () => {
    const bars: Candle[] = [];
    for (let i = 0; i < 100; i++) {
      bars.push({
        timestampMs: 1_765_612_800_000 + i * 60_000,
        open: 100 + i,
        high: i === 37 ? 999.99 : 105 + i, // spike extreme high
        low: i === 62 ? 1.01 : 95 + i,     // flash-crash extreme low
        close: 101 + i,
        volume: 10,
      });
    }

    const res = decimateCandlesOhlc(bars, 20);
    expect(res.decimated).toBe(true);
    expect(res.factor).toBe(5);
    expect(res.buckets).toHaveLength(20);

    // First bucket open === bar[0].open; last bucket close === bar[99].close
    expect(res.buckets[0]!.candle.open).toBe(bars[0]!.open);
    expect(res.buckets[19]!.candle.close).toBe(bars[99]!.close);

    // Exact global high & low extremes MUST survive decimation
    const maxHigh = Math.max(...res.buckets.map((b) => b.candle.high));
    const minLow = Math.min(...res.buckets.map((b) => b.candle.low));
    const totalVol = res.buckets.reduce((acc, b) => acc + (b.candle.volume ?? 0), 0);

    expect(maxHigh).toBe(999.99);
    expect(minLow).toBe(1.01);
    expect(totalVol).toBe(1_000);
  });
});
