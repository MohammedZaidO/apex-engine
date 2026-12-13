import { describe, expect, it } from 'vitest';
import { IntegrityTracker, analyzeRange } from '../../src/core/index.ts';
import type { Candle, MarketCalendarHint, SeriesDescriptor } from '../../src/core/index.ts';

describe('IntegrityTracker — Honest Gap Classification & Event Tracking', () => {
  it('classifies gaps without calendar or outage as unknown_coverage', () => {
    const tracker = new IntegrityTracker();
    const candles: Candle[] = [
      { timestampMs: 60_000, open: 100, high: 101, low: 99, close: 100 },
      { timestampMs: 240_000, open: 100, high: 101, low: 99, close: 100 }, // 2 missing 1m bars
    ];

    const report = tracker.buildReport({
      candles,
      timeframe: '1m',
      nowMs: 300_000,
    });

    expect(report.gaps).toHaveLength(1);
    expect(report.gaps[0]?.classification).toBe('unknown_coverage');
    expect(report.gaps[0]?.missingBarCount).toBe(2);
    expect(report.summary.unknownCoverageBarCount).toBe(2);
    expect(report.summary.coverageRatio).toBeNull();
  });

  it('classifies gaps during recorded disconnect outage or 24x7 market as confirmed_missing', () => {
    const tracker = new IntegrityTracker();
    tracker.setConnectionState('connected', 60_000);
    tracker.setConnectionState('reconnecting', 100_000);
    tracker.setConnectionState('connected', 220_000);

    const candles: Candle[] = [
      { timestampMs: 60_000, open: 100, high: 101, low: 99, close: 100 },
      { timestampMs: 240_000, open: 100, high: 101, low: 99, close: 100 },
    ];

    const report = tracker.buildReport({
      candles,
      timeframe: '1m',
      nowMs: 300_000,
    });

    expect(report.gaps[0]?.classification).toBe('confirmed_missing');
    expect(report.summary.confirmedMissingBarCount).toBe(2);
    expect(report.summary.expectedBarCount).toBe(4);
    expect(report.summary.coverageRatio).toBeCloseTo(0.5, 6);
  });

  it('classifies gaps inside declared known closures as expected_closure', () => {
    const tracker = new IntegrityTracker();
    const calendar: MarketCalendarHint = {
      continuous24x7: false,
      knownClosures: [{ fromMs: 120_000, toMs: 180_000 }],
    };
    const candles: Candle[] = [
      { timestampMs: 60_000, open: 100, high: 101, low: 99, close: 100 },
      { timestampMs: 240_000, open: 100, high: 101, low: 99, close: 100 },
    ];

    const report = tracker.buildReport({
      candles,
      timeframe: '1m',
      calendar,
      nowMs: 300_000,
    });

    expect(report.gaps[0]?.classification).toBe('expected_closure');
    expect(report.summary.confirmedMissingBarCount).toBe(0);
    expect(report.summary.coverageRatio).toBe(1);
  });
});

describe('analyzeRange — Deterministic Intelligent Range Inspector', () => {
  const descriptor: SeriesDescriptor = {
    id: 'btc-usd',
    symbol: 'BTC/USD',
    currency: 'USD',
    calendar: { continuous24x7: true },
  };

  it('computes exact return, max drawdown peak/trough, log-return volatility, and coverage', () => {
    const candles: Candle[] = [
      { timestampMs: 0, open: 100, high: 120, low: 95, close: 110, volume: 10 },
      { timestampMs: 60_000, open: 110, high: 115, low: 90, close: 99, volume: 20 }, // -25% from peak 120
      { timestampMs: 120_000, open: 99, high: 130, low: 98, close: 125, volume: 30 },
    ];

    const tracker = new IntegrityTracker();
    tracker.setConnectionState('connected', 0);
    const qualityReport = tracker.buildReport({
      candles,
      timeframe: '1m',
      calendar: descriptor.calendar,
      nowMs: 180_000,
    });

    const result = analyzeRange({
      candles,
      descriptor,
      timeframe: '1m',
      requestedRange: { fromMs: 0, toMs: 120_000 },
      qualityReport,
      nowMs: 180_000,
    });

    expect(result.schemaVersion).toBe('1.0.0');
    expect(result.metrics.observationCount).toBe(3);
    expect(result.metrics.coverageRatio).toBe(1);
    expect(result.metrics.returnAbsolute).toBe(25);
    expect(result.metrics.returnPct).toBeCloseTo(25, 6);
    expect(result.metrics.highPrice).toBe(130);
    expect(result.metrics.lowPrice).toBe(90);
    expect(result.metrics.maxDrawdownPct).toBeCloseTo(-25, 6);
    expect(result.metrics.maxDrawdownPeakMs).toBe(0);
    expect(result.metrics.maxDrawdownTroughMs).toBe(60_000);
    expect(result.metrics.totalVolume).toBe(60);

    // Verify exact sample stddev of log returns: [ln(99/110), ln(125/99)]
    const r1 = Math.log(99 / 110);
    const r2 = Math.log(125 / 99);
    const mean = (r1 + r2) / 2;
    const expectedVolPct = Math.sqrt(((r1 - mean) ** 2 + (r2 - mean) ** 2) / 1) * 100;
    expect(result.metrics.realizedVolatilityPct).toBeCloseTo(expectedVolPct, 8);
    expect(result.qualityWarnings).toEqual([]);
  });

  it('emits EMPTY_RANGE warning cleanly when no bars fall in the requested range', () => {
    const tracker = new IntegrityTracker();
    const qualityReport = tracker.buildReport({
      candles: [],
      timeframe: '1m',
      nowMs: 100_000,
    });
    const result = analyzeRange({
      candles: [],
      descriptor,
      timeframe: '1m',
      requestedRange: { fromMs: 0, toMs: 60_000 },
      qualityReport,
      nowMs: 100_000,
    });

    expect(result.effectiveRange).toBeNull();
    expect(result.metrics.observationCount).toBe(0);
    expect(result.qualityWarnings).toContain('EMPTY_RANGE');
  });
});
