import type { ApexChartHandle } from '../api/types.ts';
import type { Candle, SeriesDescriptor, Timeframe } from '../core/index.ts';

export type ReplaySpeed = 1 | 5 | 20;
export type ReplayFaultScenario = 'duplicate' | 'delayed' | 'missing_interval' | 'disconnect_recover';

export interface ReplayState {
  readonly active: boolean;
  readonly playing: boolean;
  readonly speed: ReplaySpeed;
  readonly cursor: number;
  readonly totalBars: number;
  readonly baseIntervalMs: number;
}

export type ReplayListener = (state: ReplayState) => void;

/**
 * Deterministic Market Replay & Recovery Laboratory controller.
 * Strictly isolates synthetic replay from live/streaming modes and guarantees
 * ZERO future data leakage: at cursor k, only candles[0..k-1] exist inside the chart engine.
 */
export class MarketReplayController {
  readonly #chart: ApexChartHandle;
  #candles: readonly Candle[] = [];
  #descriptor: SeriesDescriptor | null = null;
  #timeframe: Timeframe = '1m';
  #active = false;
  #playing = false;
  #speed: ReplaySpeed = 1;
  #cursor = 0;
  #baseIntervalMs: number;
  #timer: ReturnType<typeof setInterval> | null = null;
  #recoverTimer: ReturnType<typeof setTimeout> | null = null;
  #listeners = new Set<ReplayListener>();
  #destroyed = false;
  #seq = 0;

  constructor(chart: ApexChartHandle, baseIntervalMs = 500) {
    this.#chart = chart;
    this.#baseIntervalMs = Math.max(50, baseIntervalMs);
  }

  getState(): ReplayState {
    return {
      active: this.#active,
      playing: this.#playing,
      speed: this.#speed,
      cursor: this.#cursor,
      totalBars: this.#candles.length,
      baseIntervalMs: this.#baseIntervalMs,
    };
  }

  subscribe(listener: ReplayListener): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  load(
    candles: readonly Candle[],
    descriptor: SeriesDescriptor,
    timeframe: Timeframe,
    initialCursor = Math.min(40, candles.length),
  ): void {
    if (this.#destroyed) return;
    this.pause();
    this.#candles = [...candles];
    this.#descriptor = descriptor;
    this.#timeframe = timeframe;
    this.#active = true;
    this.#cursor = Math.max(1, Math.min(this.#candles.length, initialCursor));

    this.#chart.setSeries(descriptor);
    this.#chart.setTimeframe(timeframe);
    this.#chart.setConnectionState('connected');
    this.#syncHistoryToCursor();
    this.#emit();
  }

  exit(): void {
    this.pause();
    this.#active = false;
    this.#candles = [];
    this.#cursor = 0;
    this.#emit();
  }

  play(): void {
    if (this.#destroyed || !this.#active || this.#playing) return;
    if (this.#cursor >= this.#candles.length) {
      this.restart();
    }
    this.#playing = true;
    this.#scheduleTimer();
    this.#emit();
  }

  pause(): void {
    this.#playing = false;
    if (this.#timer !== null) {
      clearInterval(this.#timer);
      this.#timer = null;
    }
    if (this.#recoverTimer !== null) {
      clearTimeout(this.#recoverTimer);
      this.#recoverTimer = null;
    }
    this.#emit();
  }

  restart(initialCursor = Math.min(30, this.#candles.length)): void {
    if (this.#destroyed || !this.#active) return;
    this.pause();
    this.#cursor = Math.max(1, Math.min(this.#candles.length, initialCursor));
    this.#chart.setConnectionState('connected');
    this.#syncHistoryToCursor();
    this.#emit();
  }

  setSpeed(speed: ReplaySpeed): void {
    this.#speed = speed;
    if (this.#playing) {
      this.#scheduleTimer();
    }
    this.#emit();
  }

  stepForward(): boolean {
    if (this.#destroyed || !this.#active || !this.#descriptor) return false;
    if (this.#cursor >= this.#candles.length) {
      this.pause();
      return false;
    }
    const nextBar = this.#candles[this.#cursor]!;
    this.#cursor++;
    this.#chart.pushUpdate({
      kind: 'candle',
      symbol: this.#descriptor.symbol,
      timeframe: this.#timeframe,
      candle: nextBar,
      sequenceId: `replay-bar-${++this.#seq}`,
    });
    if (this.#cursor >= this.#candles.length) {
      this.pause();
    } else {
      this.#emit();
    }
    return true;
  }

  seek(targetCursor: number): void {
    if (this.#destroyed || !this.#active) return;
    const clamped = Math.max(1, Math.min(this.#candles.length, Math.floor(targetCursor)));
    this.#cursor = clamped;
    this.#syncHistoryToCursor();
    this.#emit();
  }

  /**
   * Injects controlled deterministic fault scenarios directly through the real chart engine.
   */
  injectScenario(scenario: ReplayFaultScenario): void {
    if (this.#destroyed || !this.#active || !this.#descriptor || this.#cursor === 0) return;
    const currentBar = this.#candles[this.#cursor - 1]!;

    if (scenario === 'duplicate') {
      const seqId = `replay-dup-${++this.#seq}`;
      const tick = {
        kind: 'tick' as const,
        symbol: this.#descriptor.symbol,
        timestampMs: currentBar.timestampMs + 2_000,
        price: currentBar.close,
        size: 1,
        sequenceId: seqId,
      };
      this.#chart.pushUpdate(tick);
      this.#chart.pushUpdate(tick);
    } else if (scenario === 'delayed') {
      const olderBar = this.#candles[Math.max(0, this.#cursor - 4)]!;
      this.#chart.pushUpdate({
        kind: 'tick',
        symbol: this.#descriptor.symbol,
        timestampMs: olderBar.timestampMs + 1_000,
        price: olderBar.close * 0.995,
        size: 2,
        sequenceId: `replay-late-${++this.#seq}`,
      });
    } else if (scenario === 'missing_interval') {
      // Skip 2 bars forward to create a real confirmed missing interval on the chart
      const skipTo = Math.min(this.#candles.length, this.#cursor + 3);
      if (skipTo > this.#cursor) {
        const landed = this.#candles[skipTo - 1]!;
        this.#cursor = skipTo;
        this.#chart.pushUpdate({
          kind: 'candle',
          symbol: this.#descriptor.symbol,
          timeframe: this.#timeframe,
          candle: landed,
          sequenceId: `replay-gap-${++this.#seq}`,
        });
      }
    } else if (scenario === 'disconnect_recover') {
      this.#chart.setConnectionState('disconnected');
      this.#chart.setConnectionState('reconnecting');
      const missedBars = this.#candles.slice(this.#cursor, Math.min(this.#candles.length, this.#cursor + 2));
      this.#cursor = Math.min(this.#candles.length, this.#cursor + missedBars.length);
      this.#recoverTimer = setTimeout(() => {
        if (this.#destroyed || !this.#active || !this.#descriptor) return;
        for (const b of missedBars) {
          this.#chart.pushUpdate({
            kind: 'correction',
            symbol: this.#descriptor.symbol,
            timeframe: this.#timeframe,
            candle: b,
            revision: 1,
          });
        }
        this.#chart.setConnectionState('connected');
        this.#emit();
      }, 250);
    }
    this.#emit();
  }

  destroy(): void {
    if (this.#destroyed) return;
    this.#destroyed = true;
    this.pause();
    this.#listeners.clear();
    this.#candles = [];
    this.#descriptor = null;
  }

  #syncHistoryToCursor(): void {
    // Strictly slice [0, cursor) so NO future bars ever exist inside SeriesStore
    const visibleSlice = this.#candles.slice(0, this.#cursor);
    this.#chart.setHistory(visibleSlice, {
      mode: 'replace',
      timeframe: this.#timeframe,
      preserveVisibleRange: false,
    });
  }

  #scheduleTimer(): void {
    if (this.#timer !== null) {
      clearInterval(this.#timer);
    }
    const intervalMs = Math.max(20, Math.round(this.#baseIntervalMs / this.#speed));
    this.#timer = setInterval(() => {
      this.stepForward();
    }, intervalMs);
  }

  #emit(): void {
    const state = this.getState();
    for (const fn of Array.from(this.#listeners)) {
      fn(state);
    }
  }
}
