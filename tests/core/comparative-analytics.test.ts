import { describe, expect, it } from 'vitest';
import { analyzeRange, buildBase100Curve, compareRanges } from '../../src/core/analytics.ts';
import { IntegrityTracker } from '../../src/core/integrity.ts';
import type { Candle, SeriesDescriptor } from '../../src/core/contracts/index.ts';

const T0 = 1_765_612_800_000;
const MIN = 60_000;

const BTC: SeriesDescriptor = {
  id: 'btc',
  symbol: 'BTC/USD',
  currency: 'USD',
  calendar: { continuous24x7: true },
};

describe('Sub-batch 10A — Comparative Range Intelligence (compareRanges)', () => {
  it('computes exact hand-calculated percentage-point deltas, absolute deltas, and base-100 normalized endpoints', () => {
    // Range A: open 100 -> close 110 (+10.00%, abs +10), peak 110 -> trough 99 (-10.00%)
    const barsA: Candle[] = [
      { timestampMs: T0, open: 100, high: 110, low: 100, close: 105, volume: 10 },
      { timestampMs: T0 + MIN, open: 105, high: 106, low: 99, close: 102, volume: 10 },
      { timestampMs: T0 + 2 * MIN, open: 102, high: 110, low: 101, close: 110, volume: 10 },
    ];
    // Range B: open 200 -> close 250 (+25.00%, abs +50), peak 250 -> trough 200 (0% after peak, or trough 190 -> -5%)
    const barsB: Candle[] = [
      { timestampMs: T0 + 10 * MIN, open: 200, high: 200, low: 190, close: 210, volume: 20 },
      { timestampMs: T0 + 11 * MIN, open: 210, high: 230, low: 220, close: 230, volume: 20 },
      { timestampMs: T0 + 12 * MIN, open: 230, high: 250, low: 237.5, close: 250, volume: 20 },
    ];

    const tracker = new IntegrityTracker();
    const resA = analyzeRange({
      candles: barsA,
      descriptor: BTC,
      timeframe: '1m',
      requestedRange: { fromMs: T0, toMs: T0 + 2 * MIN },
      qualityReport: tracker.buildReport({ candles: barsA, timeframe: '1m', calendar: BTC.calendar, nowMs: T0 + 20 * MIN }),
      nowMs: T0 + 20 * MIN,
    });
    const resB = analyzeRange({
      candles: barsB,
      descriptor: BTC,
      timeframe: '1m',
      requestedRange: { fromMs: T0 + 10 * MIN, toMs: T0 + 12 * MIN },
      qualityReport: tracker.buildReport({ candles: barsB, timeframe: '1m', calendar: BTC.calendar, nowMs: T0 + 20 * MIN }),
      nowMs: T0 + 20 * MIN,
    });

    const cmp = compareRanges(resA, resB, T0 + 20 * MIN);
    expect(cmp.schemaVersion).toBe('1.0.0');
    // Return diff: +25% - +10% = +15.0 percentage points; Absolute diff: +50 - +10 = +40
    expect(cmp.deltas.returnDiffPp).toBeCloseTo(15.0, 6);
    expect(cmp.deltas.returnAbsoluteDiff).toBeCloseTo(40.0, 6);
    // Max DD: B (-5.0%) - A (-10.0%) = +5.0 percentage points (B had shallower drawdown)
    expect(cmp.deltas.maxDrawdownDiffPp).toBeCloseTo(5.0, 6);
    expect(cmp.deltas.normalizedEndA).toBeCloseTo(110.0, 6);
    expect(cmp.deltas.normalizedEndB).toBeCloseTo(125.0, 6);
    expect(cmp.deltas.observationCountDiff).toBe(0);
    expect(cmp.deltas.coverageRatioDiff).toBeCloseTo(0, 6);
    expect(cmp.compatibilityWarnings).toHaveLength(0);
  });

  it('emits compatibility warnings for mismatched durations, mismatched timeframes, and incomplete coverage', () => {
    const barsA: Candle[] = [
      { timestampMs: T0, open: 100, high: 102, low: 98, close: 101 },
      { timestampMs: T0 + 3 * MIN, open: 101, high: 103, low: 100, close: 102 }, // 2 missing bars -> incomplete coverage
    ];
    const barsB: Candle[] = [
      { timestampMs: T0 + 20 * MIN, open: 100, high: 105, low: 99, close: 104 },
      { timestampMs: T0 + 25 * MIN, open: 104, high: 106, low: 103, close: 105 },
      { timestampMs: T0 + 30 * MIN, open: 105, high: 107, low: 104, close: 106 },
    ];

    const tracker = new IntegrityTracker();
    const resA = analyzeRange({
      candles: barsA,
      descriptor: BTC,
      timeframe: '1m',
      requestedRange: { fromMs: T0, toMs: T0 + 3 * MIN },
      qualityReport: tracker.buildReport({ candles: barsA, timeframe: '1m', calendar: BTC.calendar, nowMs: T0 + 40 * MIN }),
      nowMs: T0 + 40 * MIN,
    });
    const resB = analyzeRange({
      candles: barsB,
      descriptor: BTC,
      timeframe: '5m',
      requestedRange: { fromMs: T0 + 20 * MIN, toMs: T0 + 30 * MIN },
      qualityReport: tracker.buildReport({ candles: barsB, timeframe: '5m', calendar: BTC.calendar, nowMs: T0 + 40 * MIN }),
      nowMs: T0 + 40 * MIN,
    });

    const cmp = compareRanges(resA, resB, T0 + 40 * MIN);
    expect(cmp.compatibilityWarnings).toContain('TIMEFRAME_MISMATCH');
    expect(cmp.compatibilityWarnings).toContain('DURATION_MISMATCH');
    expect(cmp.compatibilityWarnings).toContain('INCOMPLETE_COVERAGE_A');
    expect(cmp.compatibilityWarnings).toContain('INTEGRITY_WARNINGS_PRESENT');
  });

  it('builds hand-calculated Base-100 curves with explicit gap flags and distinct raw timestamps', () => {
    const bars: Candle[] = [
      { timestampMs: T0, open: 200, high: 210, low: 198, close: 210 }, // base100 = 105
      { timestampMs: T0 + MIN, open: 210, high: 220, low: 205, close: 220 }, // base100 = 110
      // Missing T0 + 2*MIN and T0 + 3*MIN!
      { timestampMs: T0 + 4 * MIN, open: 220, high: 230, low: 215, close: 230 }, // base100 = 115, gapBefore=true
    ];
    const curve = buildBase100Curve(bars, '1m');
    expect(curve).toHaveLength(3);
    expect(curve[0]!.progress).toBe(0);
    expect(curve[0]!.base100).toBeCloseTo(105, 6);
    expect(curve[0]!.gapBefore).toBe(false);
    expect(curve[1]!.progress).toBeCloseTo(0.25, 6);
    expect(curve[1]!.base100).toBeCloseTo(110, 6);
    expect(curve[1]!.gapBefore).toBe(false);
    expect(curve[2]!.progress).toBe(1);
    expect(curve[2]!.base100).toBeCloseTo(115, 6);
    expect(curve[2]!.rawTimestampMs).toBe(T0 + 4 * MIN);
    expect(curve[2]!.gapBefore).toBe(true);
  });
});
