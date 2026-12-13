/**
 * Reproducible APEX Engine core benchmarks (1k, 10k, 100k candles + live tick burst).
 * Run via: npx tsx scripts/benchmark.ts  (or compiled with vite/node --experimental-strip-types)
 */
import { performance } from 'node:perf_hooks';
import { SeriesStore } from '../src/core/series-store.ts';
import { ViewportManager } from '../src/core/viewport.ts';
import { analyzeRange } from '../src/core/analytics.ts';
import { IntegrityTracker } from '../src/core/integrity.ts';
import { SYNTHETIC_INSTRUMENTS, generateSyntheticHistory } from '../src/feeds/synthetic-feed.ts';

function fmtMs(ms: number): string {
  return `${ms.toFixed(2)} ms`;
}

const btc = SYNTHETIC_INSTRUMENTS[0]!;
const sizes = [1_000, 10_000, 100_000];

console.log('APEX Engine — Reproducible Core Benchmark');
console.log(`Node ${process.version} | ${process.platform} ${process.arch}`);
console.log('------------------------------------------------------------------');

for (const count of sizes) {
  const candles = generateSyntheticHistory({
    instrument: btc,
    timeframe: '1m',
    barCount: count,
    endTimestampMs: 1_765_616_400_000,
  });

  const store = new SeriesStore({ maxBars: count + 10_000 });
  const tLoad0 = performance.now();
  store.setHistory(candles, { mode: 'replace' });
  const tLoad1 = performance.now();

  const viewport = new ViewportManager({ dimensions: { width: 1_200, height: 600 } });
  viewport.jumpToLive();
  const tSlice0 = performance.now();
  let sliceTotal = 0;
  for (let i = 0; i < 1_000; i++) {
    const visible = viewport.createTimeScale(store.length).getVisibleBarBounds();
    if (visible) {
      const slice = store.getVisibleSlice(visible.fromIndex, visible.toIndex);
      sliceTotal += slice.length;
    }
  }
  const tSlice1 = performance.now();

  const firstMs = candles[0]!.timestampMs;
  const lastMs = candles[candles.length - 1]!.timestampMs;
  const tracker = new IntegrityTracker();
  const tAna0 = performance.now();
  const rangeBars = store.getRangeByTime(firstMs, lastMs);
  const analysis = analyzeRange({
    descriptor: btc.descriptor,
    timeframe: '1m',
    candles: rangeBars,
    range: { fromMs: firstMs, toMs: lastMs },
    qualityReport: tracker.buildReport({
      candles: rangeBars,
      timeframe: '1m',
      calendar: btc.descriptor.calendar,
    }),
  });
  const tAna1 = performance.now();

  // Live tick burst (10,000 sequential ticks on latest candle)
  const tBurst0 = performance.now();
  for (let i = 0; i < 10_000; i++) {
    store.pushUpdate({
      kind: 'tick',
      symbol: btc.descriptor.symbol,
      timestampMs: lastMs + (i % 59) * 1_000,
      price: 94_000 + (i % 100),
      size: 1,
      sequenceId: `bench-${count}-${i}`,
    });
  }
  const tBurst1 = performance.now();

  console.log(
    `[${count.toLocaleString().padStart(7)} bars] ` +
      `load=${fmtMs(tLoad1 - tLoad0)} | ` +
      `1000x visibleSlice=${fmtMs(tSlice1 - tSlice0)} (${(sliceTotal / 1000).toFixed(0)} bars/frame) | ` +
      `fullRangeAnalytics=${fmtMs(tAna1 - tAna0)} (obs=${analysis.metrics.observationCount}) | ` +
      `10k liveTicks=${fmtMs(tBurst1 - tBurst0)}`,
  );
}
