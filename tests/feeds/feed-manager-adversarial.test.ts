import { describe, expect, it, vi } from 'vitest';
import { MarketFeedManager } from '../../src/feeds/feed-manager.ts';
import type { MarketFeedAdapter } from '../../src/feeds/index.ts';
import { SeriesStore } from '../../src/core/series-store.ts';
import type { ApexChartHandle } from '../../src/api/types.ts';
import type {
  Candle,
  FeedConnectionState,
  MarketUpdateEvent,
  SeriesDescriptor,
  Timeframe,
} from '../../src/core/index.ts';

function createChartHarness() {
  const store = new SeriesStore({ timeframe: '1m' });
  let activeSymbol = '';
  const states: FeedConnectionState[] = [];
  let emptyMsg: string | null = null;

  const handle = {
    setSeries: (d: SeriesDescriptor) => {
      activeSymbol = d.symbol;
      store.clear();
    },
    setTimeframe: (tf: Timeframe) => {
      store.setTimeframe(tf);
    },
    setHistory: (candles: readonly Candle[], opts?: { mode?: 'replace' | 'prepend'; timeframe?: Timeframe }) =>
      store.setHistory(candles, opts).receipt,
    pushUpdate: (ev: MarketUpdateEvent) => {
      if (ev.symbol !== activeSymbol) {
        return {
          status: 'rejected' as const,
          timestampMs: ev.kind === 'tick' ? ev.timestampMs : ev.candle.timestampMs,
          reason: 'Symbol mismatch',
        };
      }
      return store.pushUpdate(ev).receipt;
    },
    setConnectionState: (s: FeedConnectionState) => {
      states.push(s);
    },
    setEmptyStateMessage: (m: string | null) => {
      emptyMsg = m;
    },
  } as unknown as ApexChartHandle;

  return { handle, store, states, getEmptyMsg: () => emptyMsg };
}

const BTC: SeriesDescriptor = { id: 'btc-usd', symbol: 'BTC/USD', assetClass: 'crypto', pricePrecision: 2 };
const ETH: SeriesDescriptor = { id: 'eth-usd', symbol: 'ETH/USD', assetClass: 'crypto', pricePrecision: 2 };
const T0 = 1_765_612_800_000;

describe('Priority 1 — MarketFeedManager Adversarial Correctness', () => {
  it('1. cancels in-flight reconnect backfill AbortController on symbol switch, stop, and destroy', async () => {
    const { handle } = createChartHarness();
    const capturedSignals: AbortSignal[] = [];
    let emitState: ((s: FeedConnectionState) => void) | null = null;
    let callCount = 0;

    const adapter: MarketFeedAdapter = {
      fetchHistory: async ({ signal }) => {
        if (signal) capturedSignals.push(signal);
        callCount++;
        if (callCount === 1) {
          return [{ timestampMs: T0, open: 100, high: 105, low: 95, close: 102, volume: 10 }];
        }
        // Hang backfill request until aborted
        return new Promise((_resolve, reject) => {
          signal?.addEventListener('abort', () => reject(new Error('Aborted')), { once: true });
        });
      },
      subscribe: (_sym, _tf, handlers) => {
        emitState = handlers.onConnectionStateChange;
        handlers.onConnectionStateChange('connected');
        return () => {};
      },
      disconnect: () => {},
    };

    const mgr = new MarketFeedManager(handle, adapter, { baseReconnectDelayMs: 50 });
    await mgr.connect(BTC, '1m');

    // Trigger reconnect -> starts backfill request #2
    emitState!('reconnecting');
    emitState!('connected');
    await Promise.resolve();
    expect(capturedSignals).toHaveLength(2);
    expect(capturedSignals[1]!.aborted).toBe(false);
    expect(mgr.getDiagnostics().inFlightRequestCount).toBe(1);

    // Switching symbol MUST abort the in-flight backfill immediately!
    const switchPromise = mgr.connect(ETH, '1m');
    expect(capturedSignals[1]!.aborted).toBe(true);
    mgr.destroy();
    await switchPromise;
    expect(mgr.getDiagnostics().inFlightRequestCount).toBe(0);
  });

  it('2. reports pending live buffer overflow explicitly and triggers authoritative backfill reconciliation', async () => {
    const { handle } = createChartHarness();
    let resolveInitial!: (bars: Candle[]) => void;
    let emitUpdate!: (ev: MarketUpdateEvent) => void;
    let fetchCalls = 0;
    const overflows: number[] = [];

    const adapter: MarketFeedAdapter = {
      fetchHistory: async () => {
        fetchCalls++;
        if (fetchCalls === 1) {
          return new Promise<Candle[]>((r) => {
            resolveInitial = r;
          });
        }
        // Authoritative backfill after overflow
        return [
          { timestampMs: T0, open: 100, high: 110, low: 95, close: 108, volume: 50 },
          { timestampMs: T0 + 60_000, open: 108, high: 112, low: 106, close: 111, volume: 40 },
        ];
      },
      subscribe: (_sym, _tf, handlers) => {
        emitUpdate = handlers.onUpdate;
        handlers.onConnectionStateChange('connected');
        return () => {};
      },
      disconnect: () => {},
    };

    const mgr = new MarketFeedManager(handle, adapter, {
      maxPendingLiveBuffer: 3,
      onBufferOverflow: ({ droppedCount }) => overflows.push(droppedCount),
    });

    const connectP = mgr.connect(BTC, '1m');
    // Push 5 ticks while initial history is still in flight -> 2 overflows!
    for (let i = 0; i < 5; i++) {
      emitUpdate({
        kind: 'tick',
        symbol: 'BTC/USD',
        timestampMs: T0 + i * 1_000,
        price: 100 + i,
        sequenceId: `ov-${i}`,
      });
    }

    expect(overflows).toEqual([1, 2]);
    resolveInitial([{ timestampMs: T0, open: 100, high: 105, low: 99, close: 101, volume: 10 }]);
    await connectP;
    await new Promise((r) => setTimeout(r, 15));

    // Authoritative backfill fetch (#2) MUST have been triggered automatically!
    expect(fetchCalls).toBe(2);
    mgr.destroy();
  });

  it('3. never advances recovery watermark on rejected, invalid, or symbol-mismatched events', async () => {
    const { handle } = createChartHarness();
    let emitUpdate!: (ev: MarketUpdateEvent) => void;

    const adapter: MarketFeedAdapter = {
      fetchHistory: async () => [
        { timestampMs: T0, open: 100, high: 105, low: 95, close: 102, volume: 10 },
      ],
      subscribe: (_sym, _tf, handlers) => {
        emitUpdate = handlers.onUpdate;
        handlers.onConnectionStateChange('connected');
        return () => {};
      },
      disconnect: () => {},
    };

    const mgr = new MarketFeedManager(handle, adapter);
    await mgr.connect(BTC, '1m');
    expect(mgr.getDiagnostics().recoveryWatermarkMs).toBe(T0);

    // Malicious future-dated symbol-mismatched event -> rejected by chart
    emitUpdate({
      kind: 'tick',
      symbol: 'WRONG/USD',
      timestampMs: T0 + 999_999_000,
      price: 500,
      sequenceId: 'bad-sym',
    });
    expect(mgr.getDiagnostics().recoveryWatermarkMs).toBe(T0);

    // Invalid NaN price event -> rejected by SeriesStore
    emitUpdate({
      kind: 'tick',
      symbol: 'BTC/USD',
      timestampMs: T0 + 888_888_000,
      price: Number.NaN,
      sequenceId: 'bad-nan',
    });
    expect(mgr.getDiagnostics().recoveryWatermarkMs).toBe(T0);

    // Legitimate accepted tick -> advances watermark
    emitUpdate({
      kind: 'tick',
      symbol: 'BTC/USD',
      timestampMs: T0 + 60_000,
      price: 104,
      sequenceId: 'good-1',
    });
    expect(mgr.getDiagnostics().recoveryWatermarkMs).toBe(T0 + 60_000);
    mgr.destroy();
  });

  it('4. enforces rate-limit pacing on reconnect backfills and reports retry exhaustion', async () => {
    vi.useFakeTimers();
    try {
      const { handle } = createChartHarness();
      let emitState!: (s: FeedConnectionState) => void;
      const fetchTimes: number[] = [];
      let exhaustedCalled = false;

      const adapter: MarketFeedAdapter = {
        fetchHistory: async () => {
          fetchTimes.push(Date.now());
          return [{ timestampMs: T0, open: 100, high: 105, low: 95, close: 102, volume: 10 }];
        },
        subscribe: (_sym, _tf, handlers) => {
          emitState = handlers.onConnectionStateChange;
          return () => {};
        },
        disconnect: () => {},
      };

      const mgr = new MarketFeedManager(handle, adapter, {
        minHistoryRequestIntervalMs: 200,
        baseReconnectDelayMs: 50,
        maxReconnectAttempts: 2,
        onRetryExhausted: () => {
          exhaustedCalled = true;
        },
      });

      const p = mgr.connect(BTC, '1m');
      await vi.advanceTimersByTimeAsync(10);
      await p;
      expect(fetchTimes).toHaveLength(1);

      // First connected establishes baseline; then disconnect/reconnect triggers rate-limited backfill
      emitState('connected');
      emitState('reconnecting');
      emitState('connected');
      await vi.advanceTimersByTimeAsync(50);
      expect(fetchTimes).toHaveLength(1); // still paced!
      await vi.advanceTimersByTimeAsync(200);
      expect(fetchTimes).toHaveLength(2);
      expect(fetchTimes[1]! - fetchTimes[0]!).toBeGreaterThanOrEqual(200);

      // Exhaust maxReconnectAttempts = 2
      emitState('disconnected'); // attempt 1 scheduled
      await vi.advanceTimersByTimeAsync(60);
      emitState('disconnected'); // attempt 2 scheduled
      await vi.advanceTimersByTimeAsync(120);
      emitState('disconnected'); // attempt 3 -> exhausted!
      expect(exhaustedCalled).toBe(true);
      expect(mgr.getDiagnostics().retryExhausted).toBe(true);

      mgr.destroy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('5. detaches orphaned live subscription when initial history fails', async () => {
    const { handle, getEmptyMsg } = createChartHarness();
    let unsubscribed = false;

    const adapter: MarketFeedAdapter = {
      fetchHistory: async () => {
        throw new Error('HTTP 503');
      },
      subscribe: (_sym, _tf, handlers) => {
        handlers.onConnectionStateChange('connected');
        return () => {
          unsubscribed = true;
        };
      },
      disconnect: () => {},
    };

    const mgr = new MarketFeedManager(handle, adapter);
    await mgr.connect(BTC, '1m');

    expect(unsubscribed).toBe(true);
    expect(mgr.connectionState).toBe('disconnected');
    expect(getEmptyMsg()).toContain('HTTP 503');
    mgr.destroy();
  });
});
