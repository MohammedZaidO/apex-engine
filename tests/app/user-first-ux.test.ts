import { describe, expect, it } from 'vitest';
import { IntegrityTracker, SeriesStore, analyzeRange } from '../../src/core/index.ts';
import type { Candle, SeriesDescriptor } from '../../src/core/index.ts';
import { SYNTHETIC_INSTRUMENTS } from '../../src/feeds/index.ts';
import { buildLocalCatalog } from '../../src/app/market-discovery.ts';
import {
  renderDataQualityStory,
  renderRangeStorytelling,
  renderUnderstandCandleCard,
} from '../../src/app/storytelling.ts';

const T0 = 1_765_612_800_000;
const MIN = 60_000;
const BTC: SeriesDescriptor = {
  id: 'btc',
  symbol: 'BTC/USD',
  currency: 'USD',
  calendar: { continuous24x7: true },
};

describe('User-First Product Transformation — Storytelling, Candle Diagram & Market Discovery', () => {
  it('renders honest plain-English storytelling for valid metrics and explains unavailable metrics instead of showing zeros', () => {
    const tracker = new IntegrityTracker();
    const bars: Candle[] = [
      { timestampMs: T0, open: 100, high: 120, low: 100, close: 110 },
      { timestampMs: T0 + MIN, open: 110, high: 115, low: 90, close: 120 },
    ];
    const quality = tracker.buildReport({ candles: bars, timeframe: '1m', calendar: BTC.calendar, nowMs: T0 + 5 * MIN });
    const res = analyzeRange({
      candles: bars,
      descriptor: BTC,
      timeframe: '1m',
      requestedRange: { fromMs: T0, toMs: T0 + MIN },
      qualityReport: quality,
      nowMs: T0 + 5 * MIN,
    });

    const html = renderRangeStorytelling(res, 2);
    expect(html).toContain('The price increased by 20.00%');
    expect(html).toContain('The largest decline from an earlier price peak');
    // Only 2 bars -> volatility is unavailable (must explain rather than show 0%)
    expect(html).toContain('Unavailable');
    expect(html).toContain('Volatility requires at least 3 price intervals');
    expect(html).toContain('not guaranteed upstream price accuracy');
  });

  it('renders annotated Understand This Candle SVG and never fabricates historical intrabar ticks', () => {
    const store = new SeriesStore({ timeframe: '1m' });
    store.setHistory(
      [
        { timestampMs: T0, open: 100, high: 112, low: 96, close: 108, volume: 42 },
        { timestampMs: T0 + MIN, open: 108, high: 110, low: 105, close: 109, volume: 18 },
      ],
      { mode: 'replace', timeframe: '1m' },
    );
    const prov = store.getCandleProvenance({ timestampMs: T0, symbol: 'BTC/USD', sourceMode: 'simulated_stream' });
    const html = renderUnderstandCandleCard(prov, 2);
    expect(html).toContain('<svg');
    expect(html).toContain('Finalized candle');
    expect(html).toContain('Open: 100.00');
    expect(html).toContain('Close: 108.00');
    expect(html).toContain('Individual trade ticks inside this interval are not available');
  });

  it('renders plain-English Data Quality summary with non-color-only badges and builds market catalog', () => {
    const tracker = new IntegrityTracker();
    const quality = tracker.buildReport({
      candles: [
        { timestampMs: T0, open: 100, high: 101, low: 99, close: 100 },
        { timestampMs: T0 + 3 * MIN, open: 100, high: 102, low: 99, close: 101 },
      ],
      timeframe: '1m',
      calendar: BTC.calendar,
      nowMs: T0 + 5 * MIN,
    });
    const qHtml = renderDataQualityStory(quality);
    expect(qHtml).toContain('[!] Issues detected');
    expect(qHtml).toContain('2 expected time interval(s) were missing');

    const simCatalog = buildLocalCatalog(SYNTHETIC_INSTRUMENTS, false);
    expect(simCatalog.length).toBeGreaterThanOrEqual(3);
    expect(simCatalog.every((c) => c.availability === 'Simulated (Local)')).toBe(true);
    const liveCatalog = buildLocalCatalog(SYNTHETIC_INSTRUMENTS, true);
    expect(liveCatalog.some((c) => c.availability === 'Live (Twelve Data)')).toBe(true);
  });
});
