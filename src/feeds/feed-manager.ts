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
  readonly maxPendingLiveBuffer?: number;
  readonly onBufferOverflow?: (info: { readonly droppedCount: number; readonly symbol: string }) => void;
  readonly onRetryExhausted?: (info: { readonly attempts: number; readonly symbol: string }) => void;
}

export interface FeedManagerDiagnostics {
  readonly connectionState: FeedConnectionState;
  readonly activeSymbol: string | null;
  readonly activeTimeframe: Timeframe;
  readonly reconnectAttempts: number;
  readonly retryExhausted: boolean;
  readonly inFlightRequestCount: number;
  readonly isLoadingHistory: boolean;
  readonly isBackfilling: boolean;
  readonly pendingBufferSize: number;
  readonly pendingBufferOverflowCount: number;
  readonly recoveryWatermarkMs: EpochMs | null;
  readonly activeTimers: {
    readonly staleWatchdog: boolean;
    readonly reconnectTimer: boolean;
  };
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
 *
 * Authoritative Snapshot vs. Live-Tick Precedence:
 * 1. Initial history (`setHistory({ mode: 'replace' })`) establishes the authoritative baseline.
 * 2. Live events arriving while initial history is in flight are buffered and replayed strictly
 *    AFTER `setHistory()`. If the buffer overflows (`maxPendingLiveBuffer`), overflow is recorded
 *    and an authoritative backfill reconciliation is immediately scheduled rather than silently losing data.
 * 3. Recovery watermark (`#lastBarTimestampMs`) advances ONLY on `accepted` or `corrected` UpdateReceipts —
 *    never on `rejected`, `duplicate`, or `out_of_order` events.
 * 4. Post-reconnect backfill emits `kind: 'correction'` bars which reconcile missed intervals and
 *    authoritative OHLCV values while SeriesStore preserves `lastTickTimestampMs` on active candles.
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
  #maxPendingLiveBuffer: number;
  #onBufferOverflow: FeedManagerConfig['onBufferOverflow'];
  #onRetryExhausted: FeedManagerConfig['onRetryExhausted'];

  #sessionToken = 0;
  #activeDescriptor: SeriesDescriptor | null = null;
  #activeTimeframe: Timeframe = '1m';
  #inFlightRequests = new Set<AbortController>();
  #unsubscribeStream: (() => void) | null = null;

  #isLoadingHistory = false;
  #isBackfilling = false;
  #backfillQueued = false;
  #pendingLiveBuffer: MarketUpdateEvent[] = [];
  #pendingBufferOverflowCount = 0;
  #lastEventAtMs: EpochMs = 0;
  #lastBarTimestampMs: EpochMs | null = null;
  #lastHistoryRequestMs = 0;

  #staleTimer: ReturnType<typeof setInterval> | null = null;
  #reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  #reconnectAttempts = 0;
  #retryExhausted = false;
  #hasConnectedOnce = false;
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
    this.#maxPendingLiveBuffer = Math.max(1, config.maxPendingLiveBuffer ?? 2_000);
    this.#onBufferOverflow = config.onBufferOverflow;
    this.#onRetryExhausted = config.onRetryExhausted;
  }

  get connectionState(): FeedConnectionState {
    return this.#connectionState;
  }

  get reconnectAttempts(): number {
    return this.#reconnectAttempts;
  }

  get activeSymbol(): string | null {
    return this.#activeDescriptor?.symbol ?? null;
  }

  get activeTimeframe(): Timeframe {
    return this.#activeTimeframe;
  }

  getDiagnostics(): FeedManagerDiagnostics {
    return {
      connectionState: this.#connectionState,
      activeSymbol: this.#activeDescriptor?.symbol ?? null,
      activeTimeframe: this.#activeTimeframe,
      reconnectAttempts: this.#reconnectAttempts,
      retryExhausted: this.#retryExhausted,
      inFlightRequestCount: this.#inFlightRequests.size,
      isLoadingHistory: this.#isLoadingHistory,
      isBackfilling: this.#isBackfilling,
      pendingBufferSize: this.#pendingLiveBuffer.length,
      pendingBufferOverflowCount: this.#pendingBufferOverflowCount,
      recoveryWatermarkMs: this.#lastBarTimestampMs,
      activeTimers: {
        staleWatchdog: this.#staleTimer !== null,
        reconnectTimer: this.#reconnectTimer !== null,
      },
    };
  }

  async connect(descriptor: SeriesDescriptor, timeframe: Timeframe): Promise<void> {
    if (this.#destroyed) return;

    // Cancel every previous session, timer, and in-flight HTTP request (initial OR backfill)
    this.#teardownActiveSession();
    const token = ++this.#sessionToken;
    this.#activeDescriptor = descriptor;
    this.#activeTimeframe = timeframe;
    this.#reconnectAttempts = 0;
    this.#retryExhausted = false;
    this.#pendingLiveBuffer = [];
    this.#pendingBufferOverflowCount = 0;
    this.#isLoadingHistory = true;

    this.#chart.setSeries(descriptor);
    this.#chart.setTimeframe(timeframe);
    this.#chart.setEmptyStateMessage(`Loading ${descriptor.symbol} (${timeframe})...`);

    // 1. Start live subscription immediately; buffer updates while history is in flight
    this.#startSubscription(token, descriptor.symbol, timeframe);

    // 2. Fetch historical bars with tracked AbortSignal
    const abort = this.#trackRequest();

    try {
      if (this.#minHistoryRequestIntervalMs > 0) {
        await this.#respectRateLimit(abort.signal);
        if (token !== this.#sessionToken || this.#destroyed || abort.signal.aborted) return;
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
      const overflowed = this.#pendingBufferOverflowCount > 0;
      const buffered = this.#pendingLiveBuffer;
      this.#pendingLiveBuffer = [];
      for (let i = 0; i < buffered.length; i++) {
        this.#applyLiveEvent(buffered[i]!);
      }

      // If buffer overflowed during initial load, schedule authoritative backfill reconciliation
      if (overflowed && this.#lastBarTimestampMs !== null) {
        void this.#backfillAfterReconnect(token, descriptor.symbol, timeframe);
      }

      this.#startStaleWatchdog(token);
    } catch (err) {
      if (token !== this.#sessionToken || this.#destroyed || abort.signal.aborted) {
        return;
      }
      this.#isLoadingHistory = false;
      // Cleanly detach orphaned live subscription so unanchored ticks do not stream onto an error state
      if (this.#unsubscribeStream) {
        this.#unsubscribeStream();
        this.#unsubscribeStream = null;
      }
      this.#pendingLiveBuffer = [];
      this.#chart.setEmptyStateMessage(
        `Failed to load ${descriptor.symbol}: ${err instanceof Error ? err.message : 'Unknown error'}`,
      );
      this.#setConnectionState('disconnected');
    } finally {
      this.#inFlightRequests.delete(abort);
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

  #trackRequest(): AbortController {
    const abort = new AbortController();
    this.#inFlightRequests.add(abort);
    return abort;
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
          if (this.#pendingLiveBuffer.length >= this.#maxPendingLiveBuffer) {
            this.#pendingLiveBuffer.shift();
            this.#pendingBufferOverflowCount++;
            this.#onBufferOverflow?.({
              droppedCount: this.#pendingBufferOverflowCount,
              symbol,
            });
          }
          this.#pendingLiveBuffer.push(event);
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
          const wasRecovering =
            this.#hasConnectedOnce && (prev === 'reconnecting' || prev === 'disconnected');
          this.#hasConnectedOnce = true;
          this.#reconnectAttempts = 0;
          this.#retryExhausted = false;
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
    const receipt = this.#chart.pushUpdate(event);
    // Advance recovery watermark ONLY on genuinely accepted or corrected events;
    // rejected, invalid, symbol-mismatched, duplicate, or out-of-order events MUST NOT corrupt it.
    if (receipt.status === 'accepted' || receipt.status === 'corrected') {
      const ts = event.kind === 'tick' ? event.timestampMs : event.candle.timestampMs;
      if (Number.isFinite(ts) && (this.#lastBarTimestampMs === null || ts > this.#lastBarTimestampMs)) {
        this.#lastBarTimestampMs = ts;
      }
    }
  }

  async #backfillAfterReconnect(
    token: number,
    symbol: string,
    timeframe: Timeframe,
  ): Promise<void> {
    if (this.#lastBarTimestampMs === null) return;
    if (this.#isBackfilling) {
      // Prevent overlapping backfills; queue exactly one follow-up pass
      this.#backfillQueued = true;
      return;
    }

    this.#isBackfilling = true;
    const abort = this.#trackRequest();
    const fromMs = this.#lastBarTimestampMs;
    const toMs = Date.now();

    try {
      if (this.#minHistoryRequestIntervalMs > 0) {
        await this.#respectRateLimit(abort.signal);
        if (token !== this.#sessionToken || this.#destroyed || abort.signal.aborted) return;
      }

      const bars: readonly Candle[] = await this.#adapter.fetchHistory({
        symbol,
        timeframe,
        range: { fromMs, toMs },
        signal: abort.signal,
      });

      if (token !== this.#sessionToken || this.#destroyed || abort.signal.aborted) return;

      for (let i = 0; i < bars.length; i++) {
        const bar = bars[i]!;
        const receipt = this.#chart.pushUpdate({
          kind: 'correction',
          symbol,
          timeframe,
          candle: bar,
        });
        if (
          (receipt.status === 'accepted' || receipt.status === 'corrected') &&
          (this.#lastBarTimestampMs === null || bar.timestampMs > this.#lastBarTimestampMs)
        ) {
          this.#lastBarTimestampMs = bar.timestampMs;
        }
      }
    } catch {
      // Backfill failure is non-fatal; gap remains honestly visible in Data Integrity Lens
    } finally {
      this.#inFlightRequests.delete(abort);
      this.#isBackfilling = false;
      if (this.#backfillQueued && token === this.#sessionToken && !this.#destroyed) {
        this.#backfillQueued = false;
        void this.#backfillAfterReconnect(token, symbol, timeframe);
      }
    }
  }

  #scheduleReconnect(token: number, symbol: string, timeframe: Timeframe): void {
    if (this.#destroyed || token !== this.#sessionToken) return;
    if (this.#reconnectTimer !== null) return;
    if (this.#reconnectAttempts >= this.#maxReconnectAttempts) {
      this.#retryExhausted = true;
      this.#onRetryExhausted?.({ attempts: this.#reconnectAttempts, symbol });
      return;
    }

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
    for (const ctrl of this.#inFlightRequests) {
      ctrl.abort();
    }
    this.#inFlightRequests.clear();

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
    this.#isBackfilling = false;
    this.#backfillQueued = false;
    this.#pendingLiveBuffer = [];
    this.#pendingBufferOverflowCount = 0;
    this.#lastBarTimestampMs = null;
    this.#hasConnectedOnce = false;
    this.#activeDescriptor = null;
  }
}
