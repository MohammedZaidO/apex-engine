import { createChart } from '../../src/api/index.ts';
import type { Candle, RangeAnalysisResult } from '../../src/api/index.ts';

/**
 * Minimal typed TypeScript integration example for APEX Engine.
 */
export function mountTypedExample(container: HTMLElement): () => void {
  const chart = createChart(container, {
    timeframe: '1m',
    renderMode: 'candlestick',
  });

  chart.setSeries({
    id: 'demo-btc',
    symbol: 'BTC/USD',
    currency: 'USD',
    pricePrecision: 2,
    calendar: { continuous24x7: true },
  });

  const sampleBars: Candle[] = [
    { timestampMs: 1_735_689_600_000, open: 94_000, high: 94_200, low: 93_900, close: 94_150, volume: 120 },
    { timestampMs: 1_735_689_660_000, open: 94_150, high: 94_350, low: 94_050, close: 94_300, volume: 145 },
    { timestampMs: 1_735_689_720_000, open: 94_300, high: 94_400, low: 94_100, close: 94_220, volume: 98 },
  ];

  chart.setHistory(sampleBars);
  chart.setConnectionState('connected');

  const analysis: RangeAnalysisResult = chart.getRangeAnalysis({
    fromMs: sampleBars[0]!.timestampMs,
    toMs: sampleBars[2]!.timestampMs,
  });

  const unsubscribe = chart.subscribe('crosshairMove', (_payload) => {
    // Handle crosshair updates without touching internal series arrays
  });

  void analysis;

  return () => {
    unsubscribe();
    chart.destroy();
  };
}
