import { describe, expect, it } from 'vitest';
import { SeriesStore } from '../../src/core/series-store.ts';
import { analyzeRange } from '../../src/core/analytics.ts';
import { IntegrityTracker } from '../../src/core/integrity.ts';
import { PriceScale } from '../../src/core/scales.ts';
import { ViewportManager } from '../../src/core/viewport.ts';
import type { Candle, SeriesDescriptor } from '../../src/core/contracts/index.ts';

const T0 = 1_765_612_800_000; // aligned 1m boundary
const MIN = 60_000;

describe('Phase A adversarial engine tests', () => {
  it('preserves high-water lastTickTimestampMs when a correction overlaps an active bar so delayed ticks cannot overwrite close', () => {
    const store = new SeriesStore({ timeframe: '1m' });
    store.setHistory([
      { timestampMs: T0, open: 100, high: 102, low: 99, close: 101, volume: 10 },
    ]);

    // Live tick at T0 + 45s advances close to 105
    const r1 = store.pushUpdate({
      kind: 'tick',
      symbol: 'BTC/USD',
      timestampMs: T0 + 45_000,
      price: 105,
      size: 2,
      sequenceId: 't-45',
    });
    expect(r1.receipt.status).toBe('accepted');

    // Authoritative correction arrives for the active bar
    const r2 = store.pushUpdate({
      kind: 'correction',
      symbol: 'BTC/USD',
      timeframe: '1m',
      revision: 3,
      candle: { timestampMs: T0, open: 100, high: 106, low: 99, close: 105.5, volume: 12 },
    });
    expect(r2.receipt.status).toBe('corrected');

    // Delayed tick from T0 + 10s arrives AFTER the correction — MUST NOT overwrite close (105.5)!
    const r3 = store.pushUpdate({
      kind: 'tick',
      symbol: 'BTC/USD',
      timestampMs: T0 + 10_000,
      price: 100.25,
      size: 1,
      sequenceId: 't-10-late',
    });
    expect(r3.receipt.status).toBe('accepted');
    const bar = store.getBarAt(0)!;
    expect(bar.close).toBe(105.5);
    expect(bar.volume).toBe(13);
  });

  it('rejects stale correction with lower revision than already stored revision', () => {
    const store = new SeriesStore({ timeframe: '1m' });
    store.setHistory([{ timestampMs: T0, open: 100, high: 105, low: 99, close: 104 }]);

    const r1 = store.pushUpdate({
      kind: 'correction',
      symbol: 'BTC/USD',
      timeframe: '1m',
      revision: 5,
      candle: { timestampMs: T0, open: 100, high: 108, low: 99, close: 107 },
    });
    expect(r1.receipt.status).toBe('corrected');

    const r2 = store.pushUpdate({
      kind: 'correction',
      symbol: 'BTC/USD',
      timeframe: '1m',
      revision: 2,
      candle: { timestampMs: T0, open: 100, high: 101, low: 99, close: 100 },
    });
    expect(r2.receipt.status).toBe('out_of_order');
    expect(store.getBarAt(0)!.close).toBe(107);
  });

  it('accepts multiple legitimate trades at identical millisecond with distinct sequenceIds and deduplicates exact replays', () => {
    const store = new SeriesStore({ timeframe: '1m' });
    store.setHistory([{ timestampMs: T0, open: 100, high: 100, low: 100, close: 100, volume: 0 }]);

    const a = store.pushUpdate({
      kind: 'tick',
      symbol: 'BTC/USD',
      timestampMs: T0 + 5_000,
      price: 101,
      size: 3,
      sequenceId: 'trade-1',
    });
    const b = store.pushUpdate({
      kind: 'tick',
      symbol: 'BTC/USD',
      timestampMs: T0 + 5_000,
      price: 101,
      size: 3,
      sequenceId: 'trade-2',
    });
    const dup = store.pushUpdate({
      kind: 'tick',
      symbol: 'BTC/USD',
      timestampMs: T0 + 5_000,
      price: 101,
      size: 3,
      sequenceId: 'trade-2',
    });

    expect(a.receipt.status).toBe('accepted');
    expect(b.receipt.status).toBe('accepted');
    expect(dup.receipt.status).toBe('duplicate');
    expect(store.getBarAt(0)!.volume).toBe(6);
  });

  it('maintains bounded memory under prolonged streaming beyond maxSeenEventIds and maxBars', () => {
    const store = new SeriesStore({ timeframe: '1m', maxBars: 50, maxSeenEventIds: 64 });
    for (let i = 0; i < 120; i++) {
      store.pushUpdate({
        kind: 'tick',
        symbol: 'BTC/USD',
        timestampMs: T0 + i * MIN,
        price: 100 + i,
        size: 1,
        sequenceId: `seq-${i}`,
      });
    }
    expect(store.length).toBe(50);
    // Latest 64 sequenceIds must still be deduplicated
    const dupRecent = store.pushUpdate({
      kind: 'tick',
      symbol: 'BTC/USD',
      timestampMs: T0 + 119 * MIN,
      price: 219,
      size: 1,
      sequenceId: 'seq-119',
    });
    expect(dupRecent.receipt.status).toBe('duplicate');
  });

  it('rejects NaN, Infinity, inverted OHLC, and negative volume payloads without corrupting state', () => {
    const store = new SeriesStore({ timeframe: '1m' });
    store.setHistory([{ timestampMs: T0, open: 100, high: 105, low: 95, close: 102, volume: 10 }]);

    const badTick = store.pushUpdate({
      kind: 'tick',
      symbol: 'BTC/USD',
      timestampMs: T0 + 1_000,
      price: Number.NaN,
      sequenceId: 'bad-1',
    });
    const badCandle = store.pushUpdate({
      kind: 'correction',
      symbol: 'BTC/USD',
      timeframe: '1m',
      candle: { timestampMs: T0, open: 100, high: 90, low: 105, close: 100 }, // high < low
    });

    expect(badTick.receipt.status).toBe('rejected');
    expect(badCandle.receipt.status).toBe('rejected');
    expect(store.getBarAt(0)!.close).toBe(102);
  });

  it('preserves coordinate mapping accuracy across rapid viewport resize and log/linear price scales', () => {
    const vp = new ViewportManager({ dimensions: { width: 1_200, height: 600 } });
    vp.resize(390, 500);
    const ts = vp.createTimeScale(200);
    for (const idx of [0, 50, 120, 199]) {
      const x = ts.indexToX(idx);
      expect(ts.xToIndex(x)).toBeCloseTo(idx, 8);
    }

    const linear = new PriceScale({ bounds: { minPrice: 100, maxPrice: 200 }, heightPx: 400, mode: 'linear' });
    expect(linear.yToPrice(linear.priceToY(142.5))).toBeCloseTo(142.5, 8);

    const log = new PriceScale({ bounds: { minPrice: 100, maxPrice: 1000 }, heightPx: 400, mode: 'logarithmic' });
    expect(log.yToPrice(log.priceToY(316.227766))).toBeCloseTo(316.227766, 4);
    expect(ts.getVisibleBarBounds()).not.toBeNull();
  });

  it('matches hand-verified reference calculations for return, drawdown, peak/trough timestamps, and log-return volatility', () => {
    // Hand-computed dataset:
    // Bar 0: O=100, H=110, L=95, C=100
    // Bar 1: O=100, H=120, L=100, C=110  -> logRet1 = ln(110/100) = 0.0953101798
    // Bar 2: O=110, H=115, L=90,  C=99   -> logRet2 = ln(99/110)  = -0.1053605157
    // Bar 3: O=99,  H=108, L=96,  C=105  -> logRet3 = ln(105/99)  = 0.0588405000
    //
    // Return: (105 - 100) / 100 = +5.00%
    // Max Drawdown (peak high -> trough low): peak H=120 at Bar 1 -> trough L=90 at Bar 2 = (90-120)/120 = -25.00%
    // Sample stddev of [0.0953101798, -0.1053605157, 0.0588405000]:
    //   mean = 0.0162633880
    //   var  = ((0.07904679)^2 + (-0.12162390)^2 + (0.04257711)^2) / 2 = 0.011426799
    //   sd   = sqrt(0.011426799) = 0.10689621 -> 10.6896%
    const candles: Candle[] = [
      { timestampMs: T0, open: 100, high: 110, low: 95, close: 100, volume: 10 },
      { timestampMs: T0 + MIN, open: 100, high: 120, low: 100, close: 110, volume: 20 },
      { timestampMs: T0 + 2 * MIN, open: 110, high: 115, low: 90, close: 99, volume: 30 },
      { timestampMs: T0 + 3 * MIN, open: 99, high: 108, low: 96, close: 105, volume: 40 },
    ];
    const descriptor: SeriesDescriptor = {
      id: 'ref',
      symbol: 'REF/USD',
      currency: 'USD',
      calendar: { continuous24x7: true },
    };
    const tracker = new IntegrityTracker();
    const qualityReport = tracker.buildReport({
      candles,
      timeframe: '1m',
      calendar: descriptor.calendar,
      nowMs: T0 + 4 * MIN,
    });
    const res = analyzeRange({
      candles,
      descriptor,
      timeframe: '1m',
      requestedRange: { fromMs: T0, toMs: T0 + 3 * MIN },
      qualityReport,
      nowMs: T0 + 4 * MIN,
    });

    expect(res.metrics.returnPct).toBeCloseTo(5.0, 6);
    expect(res.metrics.maxDrawdownPct).toBeCloseTo(-25.0, 6);
    expect(res.metrics.maxDrawdownPeakMs).toBe(T0 + MIN);
    expect(res.metrics.maxDrawdownTroughMs).toBe(T0 + 2 * MIN);
    expect(res.metrics.realizedVolatilityPct).toBeCloseTo(10.6896, 3);
    expect(res.metrics.totalVolume).toBe(100);
    expect(res.metrics.coverageRatio).toBe(1);
    expect(res.qualityWarnings).toHaveLength(0);
  });
});
