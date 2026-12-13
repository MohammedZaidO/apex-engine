import { describe, expect, it, vi } from 'vitest';
import {
  IntegrityTracker,
  analyzeRange,
  computeEma,
  computeIndicatorSeries,
  computeSma,
  createChartSyncController,
} from '../../src/api/index.ts';
import type {
  ApexChartHandle,
  Candle,
  ChartEventListener,
  ChartEventMap,
  ChartEventType,
  SeriesDescriptor,
  TimeRange,
} from '../../src/api/index.ts';

const DESCRIPTOR: SeriesDescriptor = {
  id: 'btc-test',
  symbol: 'BTC/USD',
  assetClass: 'crypto',
  pricePrecision: 2,
  calendar: { continuous24x7: true },
};

const T0 = 1_700_000_000_000;
const M1 = 60_000;

function makeBar(i: number, o: number, h: number, l: number, c: number, v = 10): Candle {
  return {
    timestampMs: T0 + i * M1,
    open: o,
    high: h,
    low: l,
    close: c,
    volume: v,
  };
}

describe('Priority 1 — Intelligent Chart Annotation Coordinates (Hand-Calculated)', () => {
  it('exposes exact high/low timestamps and peak-to-trough drawdown prices matching analytics methodology', () => {
    // Bar 0: open 100, high 110, low 95, close 105
    // Bar 1: open 105, high 140 (PEAK & HIGH), low 102, close 130
    // Bar 2: open 130, high 132, low 105 (DD from 140 = -25.0%), close 110
    // Bar 3: open 110, high 115, low 91 (LOW & TROUGH: (91-140)/140 = -35.0%), close 100
    // Bar 4: open 100, high 125, low 98, close 120 (END)
    const candles: Candle[] = [
      makeBar(0, 100, 110, 95, 105),
      makeBar(1, 105, 140, 102, 130),
      makeBar(2, 130, 132, 105, 110),
      makeBar(3, 110, 115, 91, 100),
      makeBar(4, 100, 125, 98, 120),
    ];

    const range: TimeRange = { fromMs: T0, toMs: T0 + 4 * M1 };
    const integrity = new IntegrityTracker();
    const qualityReport = integrity.buildReport({
      candles,
      timeframe: '1m',
      calendar: DESCRIPTOR.calendar,
      range,
      nowMs: T0 + 5 * M1,
    });

    const res = analyzeRange({
      candles,
      descriptor: DESCRIPTOR,
      timeframe: '1m',
      requestedRange: range,
      qualityReport,
      nowMs: T0 + 5 * M1,
    });

    expect(res.metrics.startOpen).toBe(100);
    expect(res.metrics.endClose).toBe(120);
    expect(res.metrics.returnPct).toBeCloseTo(20.0, 6);
    expect(res.metrics.highPrice).toBe(140);
    expect(res.metrics.highPriceMs).toBe(T0 + 1 * M1);
    expect(res.metrics.lowPrice).toBe(91);
    expect(res.metrics.lowPriceMs).toBe(T0 + 3 * M1);
    expect(res.metrics.maxDrawdownPeakMs).toBe(T0 + 1 * M1);
    expect(res.metrics.maxDrawdownPeakPrice).toBe(140);
    expect(res.metrics.maxDrawdownTroughMs).toBe(T0 + 3 * M1);
    expect(res.metrics.maxDrawdownTroughPrice).toBe(91);
    expect(res.metrics.maxDrawdownPct).toBeCloseTo(-35.0, 6);
    expect(res.methodology.drawdownBasis).toBe('peak_high_to_trough_low_within_range');
  });
});

describe('Priority 2 — Native Zero-DOM SMA & EMA Indicators (Hand-Calculated)', () => {
  it('computes exact SMA(3) with explicit null warm-up', () => {
    const candles = [10, 20, 30, 40, 50].map((c, i) => makeBar(i, c, c, c, c));
    const sma = computeSma(candles, 3, '1m');
    expect(sma.map((p) => p.value)).toEqual([null, null, 20, 30, 40]);
    expect(sma.every((p) => !p.breaksFromPrev)).toBe(true);
  });

  it('computes exact EMA(3) seeded with 3-bar SMA and k = 2/(3+1) = 0.5', () => {
    // Closes: [10, 10, 10, 20, 10]
    // Warm-up: idx 0 -> null, idx 1 -> null
    // Seed idx 2: SMA(10, 10, 10) = 10
    // idx 3: 20 * 0.5 + 10 * 0.5 = 15
    // idx 4: 10 * 0.5 + 15 * 0.5 = 12.5
    const candles = [10, 10, 10, 20, 10].map((c, i) => makeBar(i, c, c, c, c));
    const series = computeIndicatorSeries(
      candles,
      { id: 'ema-3', type: 'ema', period: 3, color: '#38BDF8' },
      '1m',
    );
    expect(series.warmupBars).toBe(2);
    expect(series.points.map((p) => p.value)).toEqual([null, null, 10, 15, 12.5]);
  });

  it('flags missing-interval gap breaks rather than interpolating silently across gaps', () => {
    const candles: Candle[] = [
      makeBar(0, 100, 100, 100, 100),
      makeBar(1, 102, 102, 102, 102),
      makeBar(2, 104, 104, 104, 104),
      // 5-minute gap (indices 3..6 missing)
      makeBar(7, 120, 120, 120, 120),
    ];
    const ema = computeEma(candles, 2, '1m');
    expect(ema[2]!.breaksFromPrev).toBe(false);
    expect(ema[3]!.breaksFromPrev).toBe(true);
  });

  it('rejects invalid indicator periods', () => {
    expect(() => computeSma([], 0)).toThrow(RangeError);
    expect(() => computeEma([], -5)).toThrow(RangeError);
    expect(() => computeSma([], 2.5)).toThrow(RangeError);
  });
});

describe('Priority 3 — Synchronized SDK Instances (Zero Recursive Loops)', () => {
  function createMockChart(): {
    handle: ApexChartHandle;
    emit: <K extends ChartEventType>(ev: K, payload: ChartEventMap[K]) => void;
    setVisibleRange: ReturnType<typeof vi.fn>;
    setExternalCrosshair: ReturnType<typeof vi.fn>;
    listenerCount: () => number;
  } {
    const map = new Map<ChartEventType, Set<ChartEventListener<ChartEventType>>>();
    const emit = <K extends ChartEventType>(ev: K, payload: ChartEventMap[K]): void => {
      for (const fn of map.get(ev) ?? []) {
        (fn as ChartEventListener<K>)(payload);
      }
    };
    const setVisibleRange = vi.fn((r: TimeRange) => {
      // Simulate real chart emitting visibleRangeChange when setVisibleRange is called
      emit('visibleRangeChange', { fromMs: r.fromMs, toMs: r.toMs, logical: { fromIndex: 0, toIndex: 10 } });
    });
    const setExternalCrosshair = vi.fn();

    const handle = {
      subscribe<K extends ChartEventType>(ev: K, fn: ChartEventListener<K>) {
        if (!map.has(ev)) map.set(ev, new Set());
        map.get(ev)!.add(fn as ChartEventListener<ChartEventType>);
        return () => {
          map.get(ev)?.delete(fn as ChartEventListener<ChartEventType>);
        };
      },
      setVisibleRange,
      setExternalCrosshair,
    } as unknown as ApexChartHandle;

    return {
      handle,
      emit,
      setVisibleRange,
      setExternalCrosshair,
      listenerCount: () => Array.from(map.values()).reduce((sum, s) => sum + s.size, 0),
    };
  }

  it('synchronizes visible time range and crosshair timestamps without recursive loops and cleans up on destroy()', () => {
    const a = createMockChart();
    const b = createMockChart();
    const sync = createChartSyncController([a.handle, b.handle]);

    expect(a.listenerCount()).toBe(2);
    expect(b.listenerCount()).toBe(2);

    // Chart A pans -> Chart B receives setVisibleRange exactly once (no bounce back to A)
    a.emit('visibleRangeChange', { fromMs: T0, toMs: T0 + 10 * M1, logical: { fromIndex: 0, toIndex: 10 } });
    expect(b.setVisibleRange).toHaveBeenCalledTimes(1);
    expect(b.setVisibleRange).toHaveBeenCalledWith({ fromMs: T0, toMs: T0 + 10 * M1 });
    expect(a.setVisibleRange).toHaveBeenCalledTimes(0);

    // Chart B moves crosshair -> Chart A snaps external crosshair
    b.emit('crosshairMove', { timestampMs: T0 + 5 * M1, price: 3200, candle: null });
    expect(a.setExternalCrosshair).toHaveBeenCalledTimes(1);
    expect(a.setExternalCrosshair).toHaveBeenCalledWith(T0 + 5 * M1);
    expect(b.setExternalCrosshair).toHaveBeenCalledTimes(0);

    // Disable stops propagation
    sync.setEnabled(false);
    a.emit('visibleRangeChange', { fromMs: T0 + M1, toMs: T0 + 11 * M1, logical: { fromIndex: 1, toIndex: 11 } });
    expect(b.setVisibleRange).toHaveBeenCalledTimes(1);

    // Destroy removes all listeners cleanly
    sync.destroy();
    expect(sync.isEnabled()).toBe(false);
    expect(a.listenerCount()).toBe(0);
    expect(b.listenerCount()).toBe(0);
  });
});
