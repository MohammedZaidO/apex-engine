import { describe, expect, it } from 'vitest';
import { MarketFeedManager } from '../../src/feeds/feed-manager.ts';
import type { MarketFeedAdapter } from '../../src/feeds/index.ts';
import {
  TwelveDataAdapter,
  normalizeTwelveDataCandles,
  parseTwelveDataPriceEvent,
} from '../../src/feeds/twelve-data-adapter.ts';
import { SeriesStore } from '../../src/core/series-store.ts';
import type { ApexChartHandle } from '../../src/api/types.ts';
import type {
  Candle,
  FeedConnectionState,
  MarketUpdateEvent,
  SeriesDescriptor,
  Timeframe,
} from '../../src/core/index.ts';

const BTC: SeriesDescriptor = { id: 'btc-usd', symbol: 'BTC/USD', assetClass: 'crypto', pricePrecision: 2 };
const ETH: SeriesDescriptor = { id: 'eth-usd', symbol: 'ETH/USD', assetClass: 'crypto', pricePrecision: 2 };
const T0 = 1_765_612_800_000;

function makeChart() {
  const store = new SeriesStore({ timeframe: '1m' });
  let sym = '';
  let lastEmptyMsg: string | null = null;
  const handle = {
    setSeries: (d: SeriesDescriptor) => {
      sym = d.symbol;
      store.clear();
    },
    setTimeframe: (tf: Timeframe) => store.setTimeframe(tf),
    setHistory: (bars: readonly Candle[], opts?: { mode?: 'replace' | 'prepend'; timeframe?: Timeframe }) =>
      store.setHistory(bars, opts).receipt,
    pushUpdate: (ev: MarketUpdateEvent) => {
      if (ev.symbol !== sym) {
        return { status: 'rejected' as const, timestampMs: T0, reason: 'Symbol mismatch' };
      }
      return store.pushUpdate(ev).receipt;
    },
    setConnectionState: (_s: FeedConnectionState) => {},
    setEmptyStateMessage: (m: string | null) => {
      lastEmptyMsg = m;
    },
  } as unknown as ApexChartHandle;
  return { handle, store, getEmptyMsg: () => lastEmptyMsg };
}

describe('Batch 12D — Final Adversarial Audit & Regression Suite', () => {
  it('survives 10x repeated live-to-simulation mode switching with zero dangling timers or in-flight requests', async () => {
    const { handle } = makeChart();
    const makeAdapter = (price: number): MarketFeedAdapter => ({
      fetchHistory: async () => [{ timestampMs: T0, open: price, high: price + 5, low: price - 5, close: price }],
      subscribe: (_s, _t, h) => {
        h.onConnectionStateChange('connected');
        return () => {};
      },
      disconnect: () => {},
    });

    const simMgr = new MarketFeedManager(handle, makeAdapter(94_000));
    const liveMgr = new MarketFeedManager(handle, makeAdapter(48_000));

    for (let i = 0; i < 10; i++) {
      simMgr.stop();
      await liveMgr.connect(BTC, '1m');
      liveMgr.stop();
      await simMgr.connect(BTC, '1m');
    }

    expect(liveMgr.getDiagnostics().inFlightRequestCount).toBe(0);
    expect(liveMgr.getDiagnostics().activeTimers.staleWatchdog).toBe(false);
    expect(simMgr.getDiagnostics().inFlightRequestCount).toBe(0);

    simMgr.destroy();
    liveMgr.destroy();
    expect(simMgr.getDiagnostics().activeTimers.staleWatchdog).toBe(false);
    expect(liveMgr.getDiagnostics().activeTimers.reconnectTimer).toBe(false);
  });

  it('aborts obsolete requests during rapid symbol & timeframe switching', async () => {
    const { handle } = makeChart();
    const signals: AbortSignal[] = [];

    const slowAdapter: MarketFeedAdapter = {
      fetchHistory: async ({ signal }) => {
        if (signal) signals.push(signal);
        return new Promise((resolve, reject) => {
          const t = setTimeout(
            () => resolve([{ timestampMs: T0, open: 100, high: 105, low: 95, close: 102 }]),
            30,
          );
          signal?.addEventListener(
            'abort',
            () => {
              clearTimeout(t);
              reject(new Error('Aborted'));
            },
            { once: true },
          );
        });
      },
      subscribe: () => () => {},
      disconnect: () => {},
    };

    const mgr = new MarketFeedManager(handle, slowAdapter);
    const p1 = mgr.connect(BTC, '1m');
    const p2 = mgr.connect(ETH, '5m');
    const p3 = mgr.connect(BTC, '15m');
    await Promise.all([p1, p2, p3]);

    expect(signals).toHaveLength(3);
    expect(signals[0]!.aborted).toBe(true);
    expect(signals[1]!.aborted).toBe(true);
    expect(signals[2]!.aborted).toBe(false);
    expect(mgr.activeSymbol).toBe('BTC/USD');
    expect(mgr.activeTimeframe).toBe('15m');
    mgr.destroy();
  });

  it('handles HTTP 429 quota exhaustion and gateway offline cleanly without throwing unhandled errors', async () => {
    const { handle, getEmptyMsg } = makeChart();
    const quotaAdapter: MarketFeedAdapter = {
      fetchHistory: async () => {
        throw new Error('HTTP 429: API credit limit exceeded');
      },
      subscribe: () => () => {},
      disconnect: () => {},
    };

    const mgr = new MarketFeedManager(handle, quotaAdapter);
    await mgr.connect(BTC, '1m');
    expect(mgr.connectionState).toBe('disconnected');
    expect(getEmptyMsg()).toContain('429');
    mgr.destroy();

    // Unreachable local port health check must return { ok: false, configured: false } cleanly
    const offlineAdapter = new TwelveDataAdapter({ gatewayHttpUrl: 'http://127.0.0.1:19999' });
    const health = await offlineAdapter.checkGatewayHealth();
    expect(health).toEqual({ ok: false, configured: false });
  });

  it('reconciles active-candle backfill correction without letting older delayed ticks overwrite newer live close', () => {
    const store = new SeriesStore({ timeframe: '1m' });
    store.setHistory([{ timestampMs: T0, open: 100, high: 102, low: 99, close: 101 }], {
      mode: 'replace',
      timeframe: '1m',
    });

    // Newer live tick at T0 + 40s sets close = 109
    store.pushUpdate({
      kind: 'tick',
      symbol: 'BTC/USD',
      timestampMs: T0 + 40_000,
      price: 109,
    });
    expect(store.getAllCandles()[0]!.close).toBe(109);

    // Authoritative backfill correction arrives for the active bar
    store.pushUpdate({
      kind: 'correction',
      symbol: 'BTC/USD',
      timeframe: '1m',
      candle: { timestampMs: T0, open: 100, high: 110, low: 98, close: 109, volume: 25 },
      revision: 1,
    });

    // Older delayed tick at T0 + 15s MUST NOT overwrite close=109!
    store.pushUpdate({
      kind: 'tick',
      symbol: 'BTC/USD',
      timestampMs: T0 + 15_000,
      price: 97,
    });
    const finalBar = store.getAllCandles()[0]!;
    expect(finalBar.close).toBe(109);
    expect(finalBar.low).toBe(97);
  });

  it('rejects malformed provider payloads safely', () => {
    expect(normalizeTwelveDataCandles(null)).toEqual([]);
    expect(normalizeTwelveDataCandles([{ timestampMs: 'bad', open: 1, high: 2, low: 0, close: 1 }])).toEqual([]);
    expect(parseTwelveDataPriceEvent(null)).toBeNull();
    expect(parseTwelveDataPriceEvent({ event: 'price', symbol: 'BTC/USD', price: 0, timestamp: 1797156420 })).toBeNull();
    expect(parseTwelveDataPriceEvent({ event: 'price', symbol: 'BTC/USD', price: 'NaN', timestamp: 1797156420 })).toBeNull();
  });
});
