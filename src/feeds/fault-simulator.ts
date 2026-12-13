import { TIMEFRAME_MS } from '../core/index.ts';
import type {
  Candle,
  FeedConnectionState,
  MarketUpdateEvent,
  TimeRange,
  Timeframe,
} from '../core/index.ts';
import type { MarketFeedAdapter } from './index.ts';
import {
  SYNTHETIC_INSTRUMENTS,
  SyntheticMarketFeed,
  generateSyntheticHistory,
} from './synthetic-feed.ts';
import type { SyntheticInstrument } from './synthetic-feed.ts';

/**
 * Deterministic, clearly labelled synthetic MarketFeedAdapter with real fault-injection hooks
 * for demonstrating genuine engine behavior in the Data Integrity Lens Simulation Lab.
 */
export class SyntheticFaultAdapter implements MarketFeedAdapter {
  #tickIntervalMs: number;
  #activeFeed: SyntheticMarketFeed | null = null;
  #activeHandlers: {
    readonly onUpdate: (event: MarketUpdateEvent) => void;
    readonly onConnectionStateChange: (state: FeedConnectionState) => void;
  } | null = null;
  #lastTick: MarketUpdateEvent | null = null;
  #historyCache: Candle[] = [];
  #activeSymbol = SYNTHETIC_INSTRUMENTS[0]!.descriptor.symbol;
  #activeTimeframe: Timeframe = '1m';
  #staleTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(tickIntervalMs = 1_000) {
    this.#tickIntervalMs = tickIntervalMs;
  }

  #findInstrument(symbol: string): SyntheticInstrument {
    return (
      SYNTHETIC_INSTRUMENTS.find((i) => i.descriptor.symbol === symbol) ??
      SYNTHETIC_INSTRUMENTS[0]!
    );
  }

  async fetchHistory(params: {
    readonly symbol: string;
    readonly timeframe: Timeframe;
    readonly range?: TimeRange;
    readonly limit?: number;
    readonly signal?: AbortSignal;
  }): Promise<readonly Candle[]> {
    if (params.signal?.aborted) {
      throw new Error('Request aborted');
    }
    const instrument = this.#findInstrument(params.symbol);
    const barCount = params.limit ?? 240;

    // If this is a reconnect backfill request with a specific range, synthesize missing bars
    if (params.range) {
      const intervalMs = TIMEFRAME_MS[params.timeframe];
      const count = Math.max(
        1,
        Math.min(12, Math.floor((params.range.toMs - params.range.fromMs) / intervalMs) + 1),
      );
      return generateSyntheticHistory({
        instrument,
        timeframe: params.timeframe,
        barCount: count,
        endTimestampMs: params.range.toMs,
        includeDemoGap: false,
      });
    }

    const history = generateSyntheticHistory({
      instrument,
      timeframe: params.timeframe,
      barCount,
      endTimestampMs: Date.now(),
      includeDemoGap: true,
    });
    this.#historyCache = history;
    return history;
  }

  subscribe(
    symbol: string,
    timeframe: Timeframe,
    handlers: {
      readonly onUpdate: (event: MarketUpdateEvent) => void;
      readonly onConnectionStateChange: (state: FeedConnectionState) => void;
      readonly onError?: (error: Error) => void;
    },
  ): () => void {
    this.disconnect();
    this.#activeSymbol = symbol;
    this.#activeTimeframe = timeframe;
    const instrument = this.#findInstrument(symbol);
    this.#activeFeed = new SyntheticMarketFeed(instrument, timeframe, this.#tickIntervalMs);
    this.#activeHandlers = handlers;

    const stop = this.#activeFeed.start({
      onUpdate: (ev) => {
        this.#lastTick = ev;
        handlers.onUpdate(ev);
      },
      onConnectionStateChange: handlers.onConnectionStateChange,
    });

    return () => {
      stop();
      if (this.#activeHandlers === handlers) {
        this.#activeHandlers = null;
      }
    };
  }

  /**
   * Injects an exact duplicate of the most recent tick (same sequenceId).
   */
  injectDuplicateTick(): boolean {
    if (!this.#activeHandlers || !this.#lastTick) return false;
    this.#activeHandlers.onUpdate({ ...this.#lastTick });
    return true;
  }

  /**
   * Injects a late out-of-order tick targeting a closed historical bar (5 intervals ago).
   */
  injectOutOfOrderTick(): boolean {
    if (!this.#activeHandlers || !this.#activeFeed) return false;
    const intervalMs = TIMEFRAME_MS[this.#activeTimeframe];
    const oldTs = Date.now() - intervalMs * 5;
    this.#activeHandlers.onUpdate({
      kind: 'tick',
      symbol: this.#activeSymbol,
      timestampMs: oldTs,
      price: this.#activeFeed.lastPrice * 0.996,
      size: 7,
      sequenceId: `fault-ooo-${Date.now()}`,
      receivedAtMs: Date.now(),
    });
    return true;
  }

  /**
   * Injects an authoritative historical candle correction on a recent closed bar.
   */
  injectHistoricalCorrection(): boolean {
    if (!this.#activeHandlers || this.#historyCache.length < 6) return false;
    const target = this.#historyCache[this.#historyCache.length - 5]!;
    const revised: Candle = {
      timestampMs: target.timestampMs,
      open: target.open,
      high: Number((target.high * 1.0015).toFixed(4)),
      low: target.low,
      close: Number(((target.open + target.high) / 2).toFixed(4)),
      volume: (target.volume ?? 100) + 42,
    };
    this.#activeHandlers.onUpdate({
      kind: 'correction',
      symbol: this.#activeSymbol,
      timeframe: this.#activeTimeframe,
      candle: revised,
      revision: 2,
      sequenceId: `fault-corr-${Date.now()}`,
      receivedAtMs: Date.now(),
    });
    return true;
  }

  /**
   * Simulates a real feed disconnect, triggering MarketFeedManager's exponential backoff + backfill.
   */
  injectDisconnect(): boolean {
    if (!this.#activeHandlers) return false;
    if (this.#activeFeed) {
      this.#activeFeed.stop();
    }
    this.#activeHandlers.onConnectionStateChange('disconnected');
    return true;
  }

  /**
   * Pauses ticks temporarily so the real stale-feed watchdog fires, then resumes automatically.
   */
  injectStaleFeed(durationMs = 6_500): boolean {
    if (!this.#activeFeed) return false;
    this.#activeFeed.setPaused(true);
    if (this.#staleTimer !== null) clearTimeout(this.#staleTimer);
    this.#staleTimer = setTimeout(() => {
      this.#staleTimer = null;
      this.#activeFeed?.setPaused(false);
    }, durationMs);
    return true;
  }

  disconnect(): void {
    if (this.#staleTimer !== null) {
      clearTimeout(this.#staleTimer);
      this.#staleTimer = null;
    }
    if (this.#activeFeed) {
      this.#activeFeed.stop();
      this.#activeFeed = null;
    }
    this.#activeHandlers = null;
  }
}
