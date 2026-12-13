import { describe, expect, it } from 'vitest';
import {
  IntegrityTracker,
  SeriesStore,
  aggregateCandles,
  analyzeRange,
  buildBase100Curve,
  compareRanges,
} from '../../src/core/index.ts';
import type { Candle, SeriesDescriptor } from '../../src/core/index.ts';

const T0 = 1_765_612_800_000; // aligned to 5m boundary
const MIN = 60_000;
const BTC: SeriesDescriptor = {
  id: 'btc',
  symbol: 'BTC/USD',
  currency: 'USD',
  calendar: { continuous24x7: true },
};

describe('Final Audit 3 — Independent Hand-Calculated Analytical Accuracy Audit', () => {
  it('verifies OHLC aggregation (1m -> 5m) with exact hand-checked open/high/low/close/volume', () => {
    const bars1m: Candle[] = [
      { timestampMs: T0, open: 100, high: 105, low: 98, close: 102, volume: 10 },
      { timestampMs: T0 + MIN, open: 102, high: 112, low: 101, close: 108, volume: 25 },
      { timestampMs: T0 + 2 * MIN, open: 108, high: 109, low: 95, close: 99, volume: 15 },
    ];
    const agg = aggregateCandles(bars1m, '5m');
    expect(agg).toHaveLength(1);
    expect(agg[0]).toEqual({
      timestampMs: T0,
      open: 100,
      high: 112,
      low: 95,
      close: 99,
      volume: 50,
    });
  });

  it('verifies return, max drawdown, hand-calculated sample log-return volatility, coverage & Base-100', () => {
    // 4 bars with 1 missing bar between bar[1] (T0+1m) and bar[2] (T0+3m) -> expected 5 bars, observed 4 -> coverage 0.8
    const bars: Candle[] = [
      { timestampMs: T0, open: 100, high: 120, low: 100, close: 110, volume: 10 },
      { timestampMs: T0 + MIN, open: 110, high: 115, low: 90, close: 100, volume: 10 }, // DD from peak 120 -> low 90 = -25.0%
      { timestampMs: T0 + 3 * MIN, open: 100, high: 110, low: 96, close: 110, volume: 10 }, // missing T0+2m
      { timestampMs: T0 + 4 * MIN, open: 110, high: 125, low: 108, close: 120, volume: 10 },
    ];

    const tracker = new IntegrityTracker();
    const quality = tracker.buildReport({
      candles: bars,
      timeframe: '1m',
      calendar: BTC.calendar,
      nowMs: T0 + 10 * MIN,
    });
    const res = analyzeRange({
      candles: bars,
      descriptor: BTC,
      timeframe: '1m',
      requestedRange: { fromMs: T0, toMs: T0 + 4 * MIN },
      qualityReport: quality,
      nowMs: T0 + 10 * MIN,
    });

    // Return: (120 - 100) / 100 * 100 = +20.0%
    expect(res.metrics.returnAbsolute).toBeCloseTo(20, 8);
    expect(res.metrics.returnPct).toBeCloseTo(20, 8);
    // Max Drawdown: (90 - 120) / 120 * 100 = -25.0%
    expect(res.metrics.maxDrawdownPct).toBeCloseTo(-25, 8);
    expect(res.metrics.maxDrawdownPeakMs).toBe(T0);
    expect(res.metrics.maxDrawdownTroughMs).toBe(T0 + MIN);
    // Coverage: 4 / 5 = 0.8 + CONFIRMED_MISSING_INTERVALS warning
    expect(res.metrics.coverageRatio).toBeCloseTo(0.8, 8);
    expect(res.qualityWarnings).toContain('CONFIRMED_MISSING_INTERVALS');

    // Hand-calculated sample stddev of log returns: r = [ln(100/110), ln(110/100), ln(120/110)]
    const r = [Math.log(100 / 110), Math.log(110 / 100), Math.log(120 / 110)];
    const mean = (r[0]! + r[1]! + r[2]!) / 3;
    const variance = r.reduce((acc, x) => acc + (x - mean) ** 2, 0) / (r.length - 1);
    const expectedVolPct = Math.sqrt(variance) * 100;
    expect(res.metrics.realizedVolatilityPct).toBeCloseTo(expectedVolPct, 6);

    // Base-100 normalization + gap break flag at bar[2]
    const curve = buildBase100Curve(bars, '1m');
    expect(curve[0]!.base100).toBeCloseTo(110, 6);
    expect(curve[2]!.gapBefore).toBe(true);
    expect(curve[3]!.base100).toBeCloseTo(120, 6);
  });

  it('verifies finality, provenance honesty, delayed-close protection & deterministic comparison JSON', () => {
    const store = new SeriesStore({ timeframe: '1m' });
    store.setHistory(
      [
        { timestampMs: T0, open: 100, high: 105, low: 98, close: 104 },
        { timestampMs: T0 + MIN, open: 104, high: 106, low: 103, close: 105 },
      ],
      { mode: 'replace', timeframe: '1m' },
    );

    // Closed historical bar must be finalized & snapshot_only
    const closedProv = store.getCandleProvenance({ timestampMs: T0, symbol: 'BTC/USD' });
    expect(closedProv.finality).toBe('finalized');
    expect(closedProv.evidenceStatus).toBe('snapshot_only');

    // Active bar live tick + delayed older tick -> close preserved, low expanded
    store.pushUpdate({ kind: 'tick', symbol: 'BTC/USD', timestampMs: T0 + MIN + 40_000, price: 110 });
    store.pushUpdate({ kind: 'tick', symbol: 'BTC/USD', timestampMs: T0 + MIN + 10_000, price: 101 });
    const liveProv = store.getCandleProvenance({ timestampMs: T0 + MIN, symbol: 'BTC/USD' });
    expect(liveProv.finality).toBe('incomplete_live');
    expect(liveProv.candle?.close).toBe(110);
    expect(liveProv.candle?.low).toBe(101);
    expect(liveProv.counts.delayedCloseProtected).toBe(1);

    // Deterministic JSON serialization round-trip check
    const serialized = JSON.stringify(liveProv);
    expect(JSON.parse(serialized)).toEqual(liveProv);

    // Comparison warnings sanity check
    const tracker = new IntegrityTracker();
    const a = analyzeRange({
      candles: store.getAllCandles(),
      descriptor: BTC,
      timeframe: '1m',
      requestedRange: { fromMs: T0, toMs: T0 + MIN },
      qualityReport: tracker.buildReport({ candles: store.getAllCandles(), timeframe: '1m', nowMs: T0 + 5 * MIN }),
      nowMs: T0 + 5 * MIN,
    });
    const cmp = compareRanges(a, a, T0 + 5 * MIN);
    expect(cmp.deltas.returnDiffPp).toBe(0);
    expect(JSON.parse(JSON.stringify(cmp))).toEqual(cmp);
  });
});
