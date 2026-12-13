import { describe, expect, it } from 'vitest';
import { SeriesStore } from '../../src/core/series-store.ts';

const T0 = 1_765_612_800_000;

describe('Batch 13 P6 — Market Event Microscope (Candle Provenance)', () => {
  it('reports snapshot_only honestly without fabricating intrabar tick history', () => {
    const store = new SeriesStore({ timeframe: '1m' });
    store.setHistory(
      [
        { timestampMs: T0, open: 100, high: 105, low: 98, close: 104, volume: 50 },
        { timestampMs: T0 + 60_000, open: 104, high: 108, low: 103, close: 107, volume: 60 },
      ],
      { mode: 'replace', timeframe: '1m' },
    );

    const p0 = store.getCandleProvenance({
      timestampMs: T0,
      symbol: 'BTC/USD',
      exchange: 'Binance',
      sourceMode: 'live',
    });
    expect(p0.evidenceStatus).toBe('snapshot_only');
    expect(p0.origin).toBe('historical_snapshot');
    expect(p0.finality).toBe('finalized');
    expect(p0.events).toHaveLength(1);
    expect(p0.events[0]!.kind).toBe('history_snapshot');
    expect(p0.limitations.some((l) => /never fabricated/i.test(l))).toBe(true);
  });

  it('tracks live-derived updates, duplicate suppression, and delayed-close protection', () => {
    const store = new SeriesStore({ timeframe: '1m' });
    store.setHistory([{ timestampMs: T0, open: 100, high: 102, low: 99, close: 101 }], {
      mode: 'replace',
      timeframe: '1m',
    });

    // Live tick at +30s
    store.pushUpdate({ kind: 'tick', symbol: 'BTC/USD', timestampMs: T0 + 30_000, price: 108 });
    // Identical duplicate tick
    store.pushUpdate({ kind: 'tick', symbol: 'BTC/USD', timestampMs: T0 + 30_000, price: 108 });
    // Older delayed tick at +10s — close MUST remain 108 while low expands to 95!
    store.pushUpdate({ kind: 'tick', symbol: 'BTC/USD', timestampMs: T0 + 10_000, price: 95 });

    const prov = store.getCandleProvenance({
      timestampMs: T0,
      symbol: 'BTC/USD',
      exchange: 'Binance',
      sourceMode: 'live',
    });
    expect(prov.origin).toBe('reconciled_history_and_live');
    expect(prov.finality).toBe('incomplete_live');
    expect(prov.evidenceStatus).toBe('complete_live_trace');
    expect(prov.counts.acceptedUpdates).toBe(1);
    expect(prov.counts.duplicateEvents).toBe(1);
    expect(prov.counts.delayedCloseProtected).toBe(1);
    expect(prov.candle?.close).toBe(108);
    expect(prov.candle?.low).toBe(95);
  });

  it('records authoritative historical corrections, stale revision rejections, and unavailable timestamps', () => {
    const store = new SeriesStore({ timeframe: '1m' });
    store.setHistory([{ timestampMs: T0, open: 100, high: 105, low: 99, close: 102, volume: 10 }], {
      mode: 'replace',
      timeframe: '1m',
    });

    store.pushUpdate({
      kind: 'correction',
      symbol: 'BTC/USD',
      timeframe: '1m',
      candle: { timestampMs: T0, open: 100, high: 106, low: 99, close: 104, volume: 12 },
      revision: 2,
    });
    store.pushUpdate({
      kind: 'correction',
      symbol: 'BTC/USD',
      timeframe: '1m',
      candle: { timestampMs: T0, open: 100, high: 105, low: 99, close: 101, volume: 9 },
      revision: 1,
    });

    const prov = store.getCandleProvenance({ timestampMs: T0, symbol: 'BTC/USD' });
    expect(prov.counts.corrections).toBe(1);
    expect(prov.counts.latestRevision).toBe(2);
    expect(prov.counts.delayedEvents).toBe(1);

    const missing = store.getCandleProvenance({ timestampMs: T0 + 999_000, symbol: 'BTC/USD' });
    expect(missing.evidenceStatus).toBe('unavailable');
    expect(missing.candle).toBeNull();
  });
});
