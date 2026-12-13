import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApexChartHandle } from '../../src/api/types.ts';
import type {
  Candle,
  FeedConnectionState,
  MarketUpdateEvent,
  SeriesDescriptor,
  Timeframe,
} from '../../src/core/index.ts';
import { MarketFeedManager, computeBackoffDelayMs } from '../../src/feeds/index.ts';
import type { MarketFeedAdapter } from '../../src/feeds/index.ts';

function createMockChart() {
  const pushed: MarketUpdateEvent[] = [];
  const states: FeedConnectionState[] = [];
  const histories: Array<{ candles: readonly Candle[]; timeframe?: Timeframe }> = [];

  const handle = {
    setSeries: vi.fn(),
    setHistory: vi.fn((candles: readonly Candle[], opts?: { timeframe?: Timeframe }) => {
      histories.push(opts?.timeframe ? { candles, timeframe: opts.timeframe } : { candles });
      return { acceptedCount: candles.length, rejectedCount: 0, duplicateCount: 0, totalCount: candles.length };
    }),
    pushUpdate: vi.fn((ev: MarketUpdateEvent) => {
      pushed.push(ev);
      return { status: 'accepted' as const, timestampMs: ev.kind === 'tick' ? ev.timestampMs : ev.candle.timestampMs };
    }),
    setTimeframe: vi.fn(),
    setEmptyStateMessage: vi.fn(),
    setConnectionState: vi.fn((s: FeedConnectionState) => {
      states.push(s);
    }),
  } as unknown as ApexChartHandle;

  return { handle, pushed, states, histories };
}

const DESC_BTC: SeriesDescriptor = { id: 'btc', symbol: 'BTC/USD' };
const DESC_AAPL: SeriesDescriptor = { id: 'aapl', symbol: 'AAPL' };

describe('MarketFeedManager — Race Conditions, Cancellation, Backoff & Stale Watchdog', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('computes bounded exponential backoff delays deterministically', () => {
    expect(computeBackoffDelayMs(0, 500, 10_000)).toBe(500);
    expect(computeBackoffDelayMs(1, 500, 10_000)).toBe(1_000);
    expect(computeBackoffDelayMs(2, 500, 10_000)).toBe(2_000);
    expect(computeBackoffDelayMs(10, 500, 10_000)).toBe(10_000);
  });

  it('buffers live ticks arriving during in-flight history fetch and replays them in order', async () => {
    const { handle, pushed, histories } = createMockChart();
    let resolveHistory!: (bars: Candle[]) => void;
    let emitUpdate!: (ev: MarketUpdateEvent) => void;

    const adapter: MarketFeedAdapter = {
      fetchHistory: () =>
        new Promise<Candle[]>((resolve) => {
          resolveHistory = resolve;
        }),
      subscribe: (_sym, _tf, handlers) => {
        emitUpdate = handlers.onUpdate;
        handlers.onConnectionStateChange('connected');
        return () => {};
      },
      disconnect: vi.fn(),
    };

    const manager = new MarketFeedManager(handle, adapter, { staleThresholdMs: 60_000 });
    const connectPromise = manager.connect(DESC_BTC, '1m');

    // Emit a live tick BEFORE history resolves
    emitUpdate({ kind: 'tick', symbol: 'BTC/USD', timestampMs: 120_500, price: 105, sequenceId: 't1' });
    expect(pushed).toHaveLength(0); // buffered, not dropped or raced!

    resolveHistory([{ timestampMs: 60_000, open: 100, high: 102, low: 99, close: 101 }]);
    await connectPromise;

    expect(histories).toHaveLength(1);
    expect(pushed).toHaveLength(1);
    expect(pushed[0]?.kind === 'tick' && pushed[0].price).toBe(105);
    manager.destroy();
  });

  it('aborts and ignores obsolete history responses when switching symbols rapidly', async () => {
    const { handle, histories } = createMockChart();
    const resolvers: Array<{ symbol: string; resolve: (bars: Candle[]) => void; signal?: AbortSignal }> = [];

    const adapter: MarketFeedAdapter = {
      fetchHistory: (params) =>
        new Promise<Candle[]>((resolve) => {
          resolvers.push(
            params.signal
              ? { symbol: params.symbol, resolve, signal: params.signal }
              : { symbol: params.symbol, resolve },
          );
        }),
      subscribe: (_sym, _tf, handlers) => {
        handlers.onConnectionStateChange('connected');
        return () => {};
      },
      disconnect: vi.fn(),
    };

    const manager = new MarketFeedManager(handle, adapter, { staleThresholdMs: 60_000 });
    const p1 = manager.connect(DESC_BTC, '1m');
    const p2 = manager.connect(DESC_AAPL, '5m');

    // First request's AbortSignal should be aborted
    expect(resolvers[0]?.signal?.aborted).toBe(true);

    // Resolve stale BTC request first, then current AAPL request
    resolvers[0]!.resolve([{ timestampMs: 60_000, open: 999, high: 999, low: 999, close: 999 }]);
    resolvers[1]!.resolve([{ timestampMs: 300_000, open: 200, high: 202, low: 199, close: 201 }]);

    await Promise.all([p1, p2]);

    // Only AAPL history should be applied
    expect(histories).toHaveLength(1);
    expect(histories[0]?.candles[0]?.open).toBe(200);
    manager.destroy();
  });

  it('detects stale feeds via watchdog and reconnects with backfill after disconnect', async () => {
    vi.useFakeTimers();
    const { handle, states, pushed } = createMockChart();
    let connCb!: (s: FeedConnectionState) => void;
    let subscribeCount = 0;

    const adapter: MarketFeedAdapter = {
      fetchHistory: async (params) => {
        if (params.range) {
          return [{ timestampMs: 120_000, open: 101, high: 103, low: 100, close: 102 }];
        }
        return [{ timestampMs: 60_000, open: 100, high: 102, low: 99, close: 101 }];
      },
      subscribe: (_sym, _tf, handlers) => {
        subscribeCount++;
        connCb = handlers.onConnectionStateChange;
        handlers.onConnectionStateChange('connected');
        return () => {};
      },
      disconnect: vi.fn(),
    };

    const manager = new MarketFeedManager(handle, adapter, {
      staleThresholdMs: 2_000,
      baseReconnectDelayMs: 500,
    });
    await manager.connect(DESC_BTC, '1m');

    // Advance past stale threshold with no ticks
    vi.advanceTimersByTime(3_500);
    expect(states).toContain('stale');

    // Trigger disconnect -> schedules reconnect after 500ms -> reconnects & triggers backfill
    connCb('disconnected');
    expect(states).toContain('reconnecting');

    await vi.advanceTimersByTimeAsync(600);
    expect(subscribeCount).toBe(2);
    expect(pushed.some((e) => e.kind === 'correction')).toBe(true);

    manager.destroy();
  });
});
