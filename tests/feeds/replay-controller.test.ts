import { describe, expect, it, vi } from 'vitest';
import { MarketReplayController } from '../../src/feeds/replay-controller.ts';
import { SYNTHETIC_INSTRUMENTS, generateSyntheticHistory } from '../../src/feeds/synthetic-feed.ts';
import { SeriesStore } from '../../src/core/series-store.ts';
import { IntegrityTracker } from '../../src/core/integrity.ts';
import { analyzeRange } from '../../src/core/analytics.ts';
import type { ApexChartHandle } from '../../src/api/types.ts';
import type { Candle, FeedConnectionState, MarketUpdateEvent, SeriesDescriptor, TimeRange, Timeframe } from '../../src/core/index.ts';

function createFakeChartHandle(): { handle: ApexChartHandle; store: SeriesStore; integrity: IntegrityTracker } {
  const store = new SeriesStore({ timeframe: '1m' });
  const integrity = new IntegrityTracker();
  let desc: SeriesDescriptor = SYNTHETIC_INSTRUMENTS[0]!.descriptor;
  let tf: Timeframe = '1m';

  const handle = {
    setSeries: (d: SeriesDescriptor) => {
      desc = d;
    },
    setTimeframe: (t: Timeframe) => {
      tf = t;
      store.setTimeframe(t);
    },
    setHistory: (candles: readonly Candle[], opts?: { mode?: 'replace' | 'prepend'; timeframe?: Timeframe }) =>
      store.setHistory(candles, opts).receipt,
    pushUpdate: (ev: MarketUpdateEvent) => {
      const out = store.pushUpdate(ev);
      if (out.receipt.status === 'duplicate') {
        integrity.recordEvent({ kind: 'duplicate_update', severity: 'info', timestampMs: out.receipt.timestampMs, detectedAtMs: Date.now(), message: 'dup' });
      } else if (out.receipt.status === 'out_of_order') {
        integrity.recordEvent({ kind: 'out_of_order_update', severity: 'warning', timestampMs: out.receipt.timestampMs, detectedAtMs: Date.now(), message: 'ooo' });
      } else if (out.receipt.status === 'corrected') {
        integrity.recordEvent({ kind: 'historical_correction', severity: 'info', timestampMs: out.receipt.timestampMs, detectedAtMs: Date.now(), message: 'corr' });
      }
      return out.receipt;
    },
    setConnectionState: (s: FeedConnectionState) => {
      integrity.setConnectionState(s, Date.now());
    },
    getRangeAnalysis: (range: TimeRange) => {
      const candles = store.getRangeByTime(range.fromMs, range.toMs);
      return analyzeRange({
        candles,
        descriptor: desc,
        timeframe: tf,
        requestedRange: range,
        qualityReport: integrity.buildReport({ candles, timeframe: tf, calendar: desc.calendar, nowMs: Date.now() }),
        nowMs: Date.now(),
      });
    },
    getDataQuality: () =>
      integrity.buildReport({ candles: store.getAllCandles(), timeframe: tf, calendar: desc.calendar, nowMs: Date.now() }),
  } as unknown as ApexChartHandle;

  return { handle, store, integrity };
}

describe('Sub-batch 10B — MarketReplayController', () => {
  it('prevents future data leakage at every cursor position including backward scrubbing', () => {
    const { handle, store } = createFakeChartHandle();
    const btc = SYNTHETIC_INSTRUMENTS[0]!;
    const bars = generateSyntheticHistory({
      instrument: btc,
      timeframe: '1m',
      barCount: 60,
      endTimestampMs: 1_765_616_400_000,
    });

    const replay = new MarketReplayController(handle, 100);
    replay.load(bars, btc.descriptor, '1m', 20);
    expect(store.length).toBe(20);

    // Asking for full range including future bars MUST only observe the first 20 bars!
    const fullRange = { fromMs: bars[0]!.timestampMs, toMs: bars[59]!.timestampMs };
    expect(handle.getRangeAnalysis(fullRange).metrics.observationCount).toBe(20);

    // Step forward 5 bars -> 25 bars
    for (let i = 0; i < 5; i++) replay.stepForward();
    expect(store.length).toBe(25);
    expect(handle.getRangeAnalysis(fullRange).metrics.observationCount).toBe(25);

    // Scrub backward to 10 bars -> future bars 10..59 must vanish completely
    replay.seek(10);
    expect(store.length).toBe(10);
    expect(handle.getRangeAnalysis(fullRange).metrics.observationCount).toBe(10);

    replay.destroy();
  });

  it('exercises real duplicate, delayed, and missing-interval scenarios and cleans up timers on destroy()', () => {
    vi.useFakeTimers();
    try {
      const { handle } = createFakeChartHandle();
      const btc = SYNTHETIC_INSTRUMENTS[0]!;
      const bars = generateSyntheticHistory({
        instrument: btc,
        timeframe: '1m',
        barCount: 50,
        endTimestampMs: 1_765_616_400_000,
      });

      const replay = new MarketReplayController(handle, 200);
      replay.load(bars, btc.descriptor, '1m', 20);
      replay.setSpeed(5);
      replay.play();
      vi.advanceTimersByTime(120); // ~3 steps at 40ms
      expect(replay.getState().cursor).toBeGreaterThan(20);

      replay.pause();
      const pausedCursor = replay.getState().cursor;
      vi.advanceTimersByTime(500);
      expect(replay.getState().cursor).toBe(pausedCursor);

      replay.injectScenario('duplicate');
      replay.injectScenario('delayed');
      replay.injectScenario('missing_interval');
      const dq = handle.getDataQuality();
      expect(dq.summary.duplicateCount).toBe(1);
      expect(dq.summary.outOfOrderCount).toBe(1);
      expect(dq.summary.confirmedMissingBarCount).toBeGreaterThan(0);

      replay.destroy();
      vi.advanceTimersByTime(1_000);
      expect(replay.getState().playing).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
