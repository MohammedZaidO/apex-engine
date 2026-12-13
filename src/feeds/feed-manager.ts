import type { ApexChartHandle } from '../api/types.ts';
import type {
  Candle,
  EpochMs,
  FeedConnectionState,
  MarketUpdateEvent,
  SeriesDescriptor,
  Timeframe,
} from '../core/index.ts';
import type { MarketFeedAdapter } from './index.ts';

export interface FeedManagerConfig {
  readonly staleThresholdMs?: number;
  readonly baseReconnectDelayMs?: number;
  readonly maxReconnectDelayMs?: number;
  readonly maxReconnectAttempts?: number;
  readonly minHistoryRequestIntervalMs?: number;
  readonly historyLimit?: number;
}

export function computeBackoffDelayMs(
  attempt: number,
  baseDelayMs = 500,
  maxDelayMs = 30_000,
): number {
  const safeAttempt = Math.max(0, Math.floor(attempt));
  const exp = baseDelayMs * Math.pow(2, Math.min(safeAttempt, 16));
  return Math.min(maxDelayMs, exp);
}

/**
 * Orchestrates historical loading, live streaming, race-condition buffering,
 * request cancellation, bounded exponential reconnect backoff, backfill reconciliation,
 * stale-connection detection, and rate-limit pacing between any MarketFeedAdapter and ApexChartHandle.
 */
export class MarketFeedManager {
  #chart: ApexChartHandle;
  #adapter: MarketFeedAdapter;
  #staleThresholdMs: number;
  #baseReconnectDelayMs: number;
  #maxReconnectDelayMs: number;
  #maxReconnectAttempts: number;
  #minHistoryRequestIntervalMs: number;
  #historyLimit: number;

  #sessionToken = 0;
  #activeDescriptor: SeriesDescriptor | null = null;
  #activeTimeframe: Timeframe = '1m';
  #abortController: AbortController | null = null;
  #unsubscribeStream: (() => void) | null = null;

  #isLoadingHistory = false;
  #pendingLiveBuffer: MarketUpdateEvent[] = [];
  #lastEventAtMs: EpochMs = 0;
  #lastBarTimestampMs: EpochMs | null = null;
  #lastHistoryRequestMs = 0;

  #staleTimer: ReturnType<typeof setInterval> | null = null;
  #reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  #reconnectAttempts = 0;
  #connectionState: FeedConnectionState = 'disconnected';
  #destroyed = false;

  constructor(
    chart: ApexChartHandle,
    adapter: MarketFeedAdapter,
    config: FeedManagerConfig = {},
  ) {
    this.#chart = chart;
    this.#adapter = adapter;
    this.#staleThresholdMs = config.staleThresholdMs ?? 5_000;
    this.#baseReconnectDelayMs = config.baseReconnectDelayMs ?? 500;
    this.#maxReconnectDelayMs = config.maxReconnectDelayMs ?? 30_000;
    this.#maxReconnectAttempts = config.maxReconnectAttempts ?? 8;
    this.#minHistoryRequestIntervalMs = config.minHistoryRequestIntervalMs ?? 0;
    this.#historyLimit = config.historyLimit ?? 240;
  }

  get connectionState(): FeedConnectionState {
    return this.#connectionState;
  }

  get reconnectAttempts(): number {
    return this.#reconnectAttempts;
  }

  async connect(descriptor: SeriesDescriptor, timeframe: Timeframe): Promise<void> {
    if (this.#destroyed) return;

    // Cancel any previous session, timers, or in-flight HTTP requests immediately
    this.#teardownActiveSession();
    const token = ++this.#sessionToken;
    this.#activeDescriptor = descriptor;
    this.#activeTimeframe = timeframe;
    this.#reconnectAttempts = 0;
    this.#pendingLiveBuffer = [];
    this.#isLoadingHistory = true;

    this.#chart.setSeries(descriptor);
    this.#chart.setTimeframe(timeframe);
    this.#chart.setEmptyStateMessage(`Loading ${descriptor.symbol} (${timeframe})...`);

    // 1. Start live subscription immediately; buffer updates while history is in flight
    this.#startSubscription(token, descriptor.symbol, timeframe);

    // 2. Fetch historical bars with AbortSignal
    const abort = new AbortController();
    this.#abortController = abort;

    try {
      if (this.#minHistoryRequestIntervalMs > 0) {
        await this.#respectRateLimit(abort.signal);
        if (token !== this.#sessionToken || this.#destroyed) return;
      }

      const history = await this.#adapter.fetchHistory({
        symbol: descriptor.symbol,
        timeframe,
        limit: this.#historyLimit,
        signal: abort.signal,
      });

      if (token !== this.#sessionToken || this.#destroyed || abort.signal.aborted) {
        return;
      }

      this.#chart.setEmptyStateMessage(null);
      this.#chart.setHistory(history, { mode: 'replace', timeframe });
      if (history.length > 0) {
        this.#lastBarTimestampMs = history[history.length - 1]!.timestampMs;
      }

      // 3. Replay buffered live updates that arrived during history fetch
      this.#isLoadingHistory = false;
      const buffered = this.#pendingLiveBuffer;
      this.#pendingLiveBuffer = [];
      for (let i = 0; i < buffered.length; i++) {
        this.#applyLiveEvent(buffered[i]!);
      }

      this.#startStaleWatchdog(token);
    } catch (err) {
      if (token !== this.#sessionToken || this.#destroyed || abort.signal.aborted) {
        return;
      }
      this.#isLoadingHistory = false;
      this.#chart.setEmptyStateMessage(
        `Failed to load ${descriptor.symbol}: ${err instanceof Error ? err.message : 'Unknown error'}`,
      );
      this.#setConnectionState('disconnected');
    }
  }

  stop(): void {
    this.#sessionToken++;
    this.#teardownActiveSession();
    this.#setConnectionState('disconnected');
  }

  destroy(): void {
    if (this.#destroyed) return;
    this.#destroyed = true;
    this.stop();
    this.#adapter.disconnect();
  }

  #startSubscription(token: number, symbol: string, timeframe: Timeframe): void {
    this.#unsubscribeStream = this.#adapter.subscribe(symbol, timeframe, {
      onUpdate: (event) => {
        if (token !== this.#sessionToken || this.#destroyed) return;
        this.#lastEventAtMs = Date.now();
        if (this.#connectionState === 'stale') {
          this.#setConnectionState('connected');
        }
        if (this.#isLoadingHistory) {
          this.#pendingLiveBuffer.push(event);
          if (this.#pendingLiveBuffer.length > 2_000) {
            this.#pendingLiveBuffer.shift();
          }
          return;
        }
        this.#applyLiveEvent(event);
      },
      onConnectionStateChange: (state) => {
        if (token !== this.#sessionToken || this.#destroyed) return;
        const prev = this.#connectionState;
        this.#setConnectionState(state);

        if (state === 'connected') {
          this.#lastEventAtMs = Date.now();
          const wasRecovering = prev === 'reconnecting' || prev === 'disconnected';
          this.#reconnectAttempts = 0;
          if (this.#reconnectTimer !== null) {
            clearTimeout(this.#reconnectTimer);
            this.#reconnectTimer = null;
          }
          if (wasRecovering && !this.#isLoadingHistory && this.#lastBarTimestampMs !== null) {
            void this.#backfillAfterReconnect(token, symbol, timeframe);
          }
        } else if (state === 'disconnected') {
          this.#scheduleReconnect(token, symbol, timeframe);
        }
      },
    });
  }

  #applyLiveEvent(event: MarketUpdateEvent): void {
    this.#chart.pushUpdate(event);
    const ts = event.kind === 'tick' ? event.timestampMs : event.candle.timestampMs;
    if (this.#lastBarTimestampMs === null || ts > this.#lastBarTimestampMs) {
      this.#lastBarTimestampMs = ts;
    }
  }

  async #backfillAfterReconnect(
    token: number,
    symbol: string,
    timeframe: Timeframe,
  ): Promise<void> {
    if (this.#lastBarTimestampMs === null) return;
    const abort = new AbortController();
    const fromMs = this.#lastBarTimestampMs;
    const toMs = Date.now();
    try {
      const bars: readonly Candle[] = await this.#adapter.fetchHistory({
        symbol,
        timeframe,
        range: { fromMs, toMs },
        signal: abort.signal,
      });
      if (token !== this.#sessionToken || this.#destroyed) return;
      for (let i = 0; i < bars.length; i++) {
        this.#chart.pushUpdate({
          kind: 'correction',
          symbol,
          timeframe,
          candle: bars[i]!,
        });
      }
    } catch {
      // Backfill failure is non-fatal; gap remains honestly visible in Data Integrity Lens
    }
  }

  #scheduleReconnect(token: number, symbol: string, timeframe: Timeframe): void {
    if (this.#destroyed || token !== this.#sessionToken) return;
    if (this.#reconnectTimer !== null) return;
    if (this.#reconnectAttempts >= this.#maxReconnectAttempts) return;

    const delayMs = computeBackoffDelayMs(
      this.#reconnectAttempts,
      this.#baseReconnectDelayMs,
      this.#maxReconnectDelayMs,
    );
    this.#reconnectAttempts++;
    this.#setConnectionState('reconnecting');

    this.#reconnectTimer = setTimeout(() => {
      this.#reconnectTimer = null;
      if (token !== this.#sessionToken || this.#destroyed) return;
      if (this.#unsubscribeStream) {
        this.#unsubscribeStream();
        this.#unsubscribeStream = null;
      }
      this.#startSubscription(token, symbol, timeframe);
    }, delayMs);
  }

  #startStaleWatchdog(token: number): void {
    if (this.#staleTimer !== null) {
      clearInterval(this.#staleTimer);
    }
    this.#lastEventAtMs = Date.now();
    const checkEveryMs = Math.max(500, Math.floor(this.#staleThresholdMs / 2));
    this.#staleTimer = setInterval(() => {
      if (token !== this.#sessionToken || this.#destroyed) return;
      if (
        this.#connectionState === 'connected' &&
        Date.now() - this.#lastEventAtMs > this.#staleThresholdMs
      ) {
        this.#setConnectionState('stale');
      }
    }, checkEveryMs);
  }

  #setConnectionState(state: FeedConnectionState): void {
    this.#connectionState = state;
    this.#chart.setConnectionState(state);
  }

  async #respectRateLimit(signal: AbortSignal): Promise<void> {
    if (this.#minHistoryRequestIntervalMs <= 0) return;
    const elapsed = Date.now() - this.#lastHistoryRequestMs;
    const waitMs = this.#minHistoryRequestIntervalMs - elapsed;
    if (waitMs > 0) {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, waitMs);
        signal.addEventListener(
          'abort',
          () => {
            clearTimeout(timer);
            reject(new Error('Aborted'));
          },
          { once: true },
        );
      });
    }
    this.#lastHistoryRequestMs = Date.now();
  }

  #teardownActiveSession(): void {
    if (this.#abortController) {
      this.#abortController.abort();
      this.#abortController = null;
    }
    if (this.#unsubscribeStream) {
      this.#unsubscribeStream();
      this.#unsubscribeStream = null;
    }
    if (this.#staleTimer !== null) {
      clearInterval(this.#staleTimer);
      this.#staleTimer = null;
    }
    if (this.#reconnectTimer !== null) {
      clearTimeout(this.#reconnectTimer);
      this.#reconnectTimer = null;
    }
    this.#isLoadingHistory = false;
    this.#pendingLiveBuffer = [];
    this.#activeDescriptor = null;
  }

  get activeSymbol(): string | null {
    return this.#activeDescriptor?.symbol ?? null;
  }

  get activeTimeframe(): Timeframe {
    return this.#activeTimeframe;
  }
}
