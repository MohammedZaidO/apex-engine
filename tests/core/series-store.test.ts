import { describe, expect, it } from 'vitest';
import { SeriesStore, aggregateCandles } from '../../src/core/index.ts';
import type { Candle } from '../../src/core/index.ts';

function makeBar(ts: number, price: number, volume = 100): Candle {
  return {
    timestampMs: ts,
    open: price,
    high: price + 2,
    low: price - 2,
    close: price + 1,
    volume,
  };
}

describe('SeriesStore — History, Ordering, Prepending & Bounded Storage', () => {
  it('sorts unsorted history, deduplicates timestamps, and rejects invalid bars', () => {
    const store = new SeriesStore({ timeframe: '1m' });
    const outcome = store.setHistory([
      makeBar(180_000, 102),
      makeBar(60_000, 100),
      makeBar(120_000, 101),
      makeBar(120_000, 101.5), // duplicate timestamp
      { timestampMs: 240_000, open: 100, high: 90, low: 80, close: 95 }, // invalid high < open
    ]);

    expect(outcome.receipt.acceptedCount).toBe(3);
    expect(outcome.receipt.duplicateCount).toBe(1);
    expect(outcome.receipt.rejectedCount).toBe(1);
    expect(store.length).toBe(3);
    expect(store.getBarAt(0)?.timestampMs).toBe(60_000);
    expect(store.getBarAt(1)?.open).toBe(101.5);
    expect(store.getBarAt(2)?.timestampMs).toBe(180_000);
  });

  it('prepends older history without losing live bars and reports exact prependedCount', () => {
    const store = new SeriesStore({ timeframe: '1m' });
    store.setHistory([makeBar(180_000, 103), makeBar(240_000, 104)]);

    const prependOutcome = store.setHistory(
      [makeBar(60_000, 101), makeBar(120_000, 102), makeBar(180_000, 999)],
      { mode: 'prepend' },
    );

    expect(prependOutcome.prependedCount).toBe(2);
    expect(prependOutcome.receipt.duplicateCount).toBe(1);
    expect(store.length).toBe(4);
    expect(store.getBarAt(0)?.timestampMs).toBe(60_000);
    // Existing live bar at 180_000 is preserved over overlap
    expect(store.getBarAt(2)?.open).toBe(103);
  });

  it('enforces bounded storage by evicting oldest bars', () => {
    const store = new SeriesStore({ maxBars: 3, timeframe: '1m' });
    store.setHistory([
      makeBar(60_000, 100),
      makeBar(120_000, 101),
      makeBar(180_000, 102),
      makeBar(240_000, 103),
      makeBar(300_000, 104),
    ]);

    expect(store.length).toBe(3);
    expect(store.getFirstTimestampMs()).toBe(180_000);
    expect(store.getLastTimestampMs()).toBe(300_000);
  });

  it('supports binary-search time range queries and defensive visible slicing', () => {
    const store = new SeriesStore({ timeframe: '1m' });
    const bars: Candle[] = [];
    for (let i = 0; i < 100; i++) {
      bars.push(makeBar(i * 60_000, 100 + i));
    }
    store.setHistory(bars);

    expect(store.findIndexByTimestamp(42 * 60_000)).toBe(42);
    expect(store.findIndexByTimestamp(42 * 60_000 + 500)).toBe(-1);

    const range = store.getRangeByTime(10 * 60_000, 15 * 60_000);
    expect(range.length).toBe(6);
    expect(range[0]?.timestampMs).toBe(10 * 60_000);
    expect(range[5]?.timestampMs).toBe(15 * 60_000);

    const slice = store.getVisibleSlice(5, 8);
    expect(slice.length).toBe(4);
    expect(slice[0]?.timestampMs).toBe(5 * 60_000);
  });
});

describe('SeriesStore — Tick Semantics, Explicit Identity, Out-of-Order & Corrections', () => {
  it('treats same-timestamp ticks with distinct sequenceIds as distinct trades, and rejects duplicate sequenceId', () => {
    const store = new SeriesStore({ timeframe: '1m' });
    const r1 = store.pushUpdate({
      kind: 'tick',
      symbol: 'BTC/USD',
      timestampMs: 60_500,
      price: 50_000,
      size: 2,
      sequenceId: 'seq-1',
    });
    const r2 = store.pushUpdate({
      kind: 'tick',
      symbol: 'BTC/USD',
      timestampMs: 60_500, // same timestamp, distinct trade id
      price: 50_100,
      size: 3,
      sequenceId: 'seq-2',
    });
    const dup = store.pushUpdate({
      kind: 'tick',
      symbol: 'BTC/USD',
      timestampMs: 60_500,
      price: 50_100,
      size: 3,
      sequenceId: 'seq-2',
    });

    expect(r1.receipt.status).toBe('accepted');
    expect(r2.receipt.status).toBe('accepted');
    expect(dup.receipt.status).toBe('duplicate');

    const bar = store.getBarAt(0)!;
    expect(bar.timestampMs).toBe(60_000);
    expect(bar.open).toBe(50_000);
    expect(bar.high).toBe(50_100);
    expect(bar.close).toBe(50_100);
    expect(bar.volume).toBe(5);
  });

  it('prevents an older in-bar tick from overwriting the candle closing price', () => {
    const store = new SeriesStore({ timeframe: '1m' });
    store.pushUpdate({
      kind: 'tick',
      symbol: 'AAPL',
      timestampMs: 60_000 + 30_000,
      price: 200,
      size: 10,
      sequenceId: 1,
    });
    store.pushUpdate({
      kind: 'tick',
      symbol: 'AAPL',
      timestampMs: 60_000 + 45_000,
      price: 205,
      size: 5,
      sequenceId: 2,
    });
    // Late tick from 60_000 + 10_000 (earlier than both 30s and 45s)
    const late = store.pushUpdate({
      kind: 'tick',
      symbol: 'AAPL',
      timestampMs: 60_000 + 10_000,
      price: 195,
      size: 8,
      sequenceId: 3,
    });

    expect(late.receipt.status).toBe('accepted');
    const bar = store.getBarAt(0)!;
    expect(bar.open).toBe(195); // earliest tick became open
    expect(bar.low).toBe(195);
    expect(bar.high).toBe(205);
    expect(bar.close).toBe(205); // MUST NOT be overwritten by older 195 tick
    expect(bar.volume).toBe(23);
  });

  it('quarantines late ticks for closed bars and supports authoritative historical corrections & backfill', () => {
    const store = new SeriesStore({ timeframe: '1m', outOfOrderPolicy: 'quarantine' });
    store.setHistory([makeBar(60_000, 100), makeBar(180_000, 105)]);

    const lateTick = store.pushUpdate({
      kind: 'tick',
      symbol: 'AAPL',
      timestampMs: 65_000,
      price: 90,
      sequenceId: 99,
    });
    expect(lateTick.receipt.status).toBe('out_of_order');
    expect(store.getBarAt(0)?.close).toBe(101); // closed bar untouched

    // Authoritative backfill inserts missing 120_000 bar
    const backfill = store.pushUpdate({
      kind: 'correction',
      symbol: 'AAPL',
      timeframe: '1m',
      candle: makeBar(120_000, 102),
    });
    expect(backfill.receipt.status).toBe('corrected');
    expect(backfill.barAdded).toBe(true);
    expect(store.length).toBe(3);
    expect(store.getBarAt(1)?.timestampMs).toBe(120_000);

    // Authoritative revision updates existing 60_000 bar
    const revision = store.pushUpdate({
      kind: 'correction',
      symbol: 'AAPL',
      timeframe: '1m',
      candle: { timestampMs: 60_000, open: 100, high: 104, low: 98, close: 103, volume: 150 },
    });
    expect(revision.receipt.status).toBe('corrected');
    expect(store.getBarAt(0)?.close).toBe(103);
  });
});

describe('aggregateCandles — Timeframe Aggregation', () => {
  it('aggregates 1m bars into 5m bars deterministically', () => {
    const oneMin: Candle[] = [
      { timestampMs: 0, open: 10, high: 12, low: 9, close: 11, volume: 10 },
      { timestampMs: 60_000, open: 11, high: 15, low: 10, close: 14, volume: 20 },
      { timestampMs: 120_000, open: 14, high: 14, low: 8, close: 9, volume: 30 },
      { timestampMs: 300_000, open: 9, high: 13, low: 9, close: 12, volume: 40 },
    ];
    const fiveMin = aggregateCandles(oneMin, '5m');
    expect(fiveMin).toHaveLength(2);
    expect(fiveMin[0]).toEqual({
      timestampMs: 0,
      open: 10,
      high: 15,
      low: 8,
      close: 9,
      volume: 60,
    });
    expect(fiveMin[1]).toEqual({
      timestampMs: 300_000,
      open: 9,
      high: 13,
      low: 9,
      close: 12,
      volume: 40,
    });
  });
});
