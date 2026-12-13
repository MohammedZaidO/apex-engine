import { describe, expect, it } from 'vitest';
import fixtures from '../fixtures/portable-core-fixtures.json' with { type: 'json' };
import {
  IntegrityTracker,
  PriceScale,
  SeriesStore,
  TimeScale,
  aggregateCandles,
  analyzeRange,
} from '../../src/core/index.ts';
import type { Candle, MarketUpdateEvent, Timeframe } from '../../src/core/index.ts';

describe('Priority 3 — Shared Deterministic Portable-Core JSON Fixtures', () => {
  it('matches coordinate mapping vectors (PriceScale + TimeScale)', () => {
    const pCfg = fixtures.coordinateMapping.linearPriceScale;
    const ps = new PriceScale({
      mode: 'linear',
      bounds: pCfg.bounds,
      heightPx: pCfg.heightPx,
    });
    for (const c of pCfg.cases) {
      expect(ps.priceToY(c.price)).toBeCloseTo(c.expectedY, 6);
      expect(ps.yToPrice(c.expectedY)).toBeCloseTo(c.price, 6);
    }

    const tCfg = fixtures.coordinateMapping.timeScale;
    const ts = new TimeScale({
      widthPx: tCfg.widthPx,
      barSpacingPx: tCfg.barSpacingPx,
      rightOffsetBars: tCfg.rightOffsetBars,
      totalBars: tCfg.totalBars,
    });
    for (const c of tCfg.cases) {
      expect(ts.indexToX(c.index)).toBeCloseTo(c.expectedX, 6);
      expect(ts.xToIndex(c.expectedX)).toBeCloseTo(c.index, 6);
    }
  });

  it('matches 1m -> 5m OHLCV candle aggregation vectors', () => {
    const agg = aggregateCandles(
      fixtures.candleAggregation.inputBars as Candle[],
      fixtures.candleAggregation.targetTimeframe as Timeframe,
    );
    expect(agg).toEqual(fixtures.candleAggregation.expectedBars);
  });

  it('matches duplicate & out-of-order delayed-close protection vectors', () => {
    const f = fixtures.outOfOrderAndDeduplication;
    const store = new SeriesStore({ timeframe: f.timeframe as Timeframe });
    store.setHistory(f.initialHistory as Candle[], { mode: 'replace', timeframe: f.timeframe as Timeframe });

    const statuses = (f.events as MarketUpdateEvent[]).map((ev) => store.pushUpdate(ev).receipt.status);
    expect(statuses).toEqual(f.expectedStatuses);
    expect(store.getAllCandles()[0]).toEqual(f.expectedFinalCandle);
  });

  it('matches hand-calculated range analytics vectors', () => {
    const f = fixtures.rangeAnalytics;
    const candles = f.candles as Candle[];
    const tracker = new IntegrityTracker();
    const res = analyzeRange({
      candles,
      descriptor: { id: 'btc', symbol: f.symbol, assetClass: 'crypto', pricePrecision: 2 },
      timeframe: f.timeframe as Timeframe,
      requestedRange: { fromMs: candles[0]!.timestampMs, toMs: candles[candles.length - 1]!.timestampMs },
      qualityReport: tracker.buildReport({ candles, timeframe: f.timeframe as Timeframe, nowMs: 1_765_613_000_000 }),
      nowMs: 1_765_613_000_000,
    });

    expect(res.metrics.observationCount).toBe(f.expected.observationCount);
    expect(res.metrics.returnPct).toBeCloseTo(f.expected.returnPct, 6);
    expect(res.metrics.returnAbsolute).toBeCloseTo(f.expected.returnAbsolute, 6);
    expect(res.metrics.maxDrawdownPct).toBeCloseTo(f.expected.maxDrawdownPct, 6);
    expect(res.metrics.highPrice).toBe(f.expected.highPrice);
    expect(res.metrics.lowPrice).toBe(f.expected.lowPrice);
    expect(res.metrics.totalVolume).toBe(f.expected.totalVolume);
  });
});
