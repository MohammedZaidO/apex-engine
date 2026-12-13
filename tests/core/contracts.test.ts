import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CHART_OPTIONS,
  RANGE_ANALYSIS_SCHEMA_VERSION,
  TIMEFRAME_MS,
  alignTimestampToTimeframe,
  isValidEpochMs,
  isValidTimeframe,
  validateCandle,
  validateTickEvent,
  validateTimeRange,
} from '../../src/core/index.ts';
import type { Candle, DataQualityEvent, TickEvent } from '../../src/core/index.ts';

describe('APEX Portable Core — Time Contracts', () => {
  it('validates canonical UTC epoch millisecond timestamps', () => {
    expect(isValidEpochMs(0)).toBe(true);
    expect(isValidEpochMs(1_735_689_600_000)).toBe(true);
    expect(isValidEpochMs(-1)).toBe(false);
    expect(isValidEpochMs(1234.5)).toBe(false);
    expect(isValidEpochMs(Number.NaN)).toBe(false);
    expect(isValidEpochMs(Number.POSITIVE_INFINITY)).toBe(false);
  });

  it('validates supported timeframes and aligns timestamps to bar open', () => {
    expect(isValidTimeframe('1s')).toBe(true);
    expect(isValidTimeframe('1m')).toBe(true);
    expect(isValidTimeframe('1d')).toBe(true);
    expect(isValidTimeframe('2m')).toBe(false);

    expect(TIMEFRAME_MS['1m']).toBe(60_000);
    expect(alignTimestampToTimeframe(1_735_689_645_123, '1m')).toBe(1_735_689_600_000);
  });

  it('validates TimeRange ordering and finiteness', () => {
    expect(validateTimeRange({ fromMs: 1_000, toMs: 2_000 }).valid).toBe(true);
    expect(validateTimeRange({ fromMs: 1_000, toMs: 1_000 }).valid).toBe(true);
    expect(validateTimeRange({ fromMs: 2_000, toMs: 1_000 }).valid).toBe(false);
    expect(validateTimeRange({ fromMs: -10, toMs: 1_000 }).valid).toBe(false);
  });
});

describe('APEX Portable Core — Market & Quality Contracts', () => {
  it('accepts valid OHLCV candles and rejects invariant violations', () => {
    const validCandle: Candle = {
      timestampMs: 1_735_689_600_000,
      open: 100,
      high: 105.5,
      low: 98.25,
      close: 103,
      volume: 1_250,
    };
    expect(validateCandle(validCandle).valid).toBe(true);

    expect(validateCandle({ ...validCandle, high: 99 }).valid).toBe(false);
    expect(validateCandle({ ...validCandle, low: 101 }).valid).toBe(false);
    expect(validateCandle({ ...validCandle, volume: -5 }).valid).toBe(false);
    expect(validateCandle({ ...validCandle, close: Number.NaN }).valid).toBe(false);
  });

  it('validates real-time tick events', () => {
    const tick: TickEvent = {
      kind: 'tick',
      symbol: 'AAPL',
      timestampMs: 1_735_689_601_000,
      price: 192.45,
      size: 10,
    };
    expect(validateTickEvent(tick).valid).toBe(true);
    expect(validateTickEvent({ ...tick, symbol: '   ' }).valid).toBe(false);
    expect(validateTickEvent({ ...tick, price: -1 }).valid).toBe(false);
  });

  it('provides sane defaults and versioned analytics schema metadata', () => {
    expect(DEFAULT_CHART_OPTIONS.theme.background).toBe('#0B0E11');
    expect(DEFAULT_CHART_OPTIONS.integrity.outOfOrderPolicy).toBe('quarantine');
    expect(RANGE_ANALYSIS_SCHEMA_VERSION).toBe('1.0.0');

    const qualityEvent: DataQualityEvent = {
      id: 'dq-1',
      kind: 'missing_interval',
      severity: 'warning',
      timestampMs: 1_735_689_660_000,
      detectedAtMs: 1_735_689_720_000,
      gapClassification: 'confirmed_missing',
      missingBarCount: 2,
      message: '2 bars missing during active session.',
    };
    expect(qualityEvent.gapClassification).toBe('confirmed_missing');
  });
});
