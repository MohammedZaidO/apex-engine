import { describe, expect, it } from 'vitest';
import {
  TwelveDataAdapter,
  normalizeTwelveDataCandles,
  parseTwelveDataPriceEvent,
} from '../../src/feeds/twelve-data-adapter.ts';

describe('Batch 11 — TwelveDataAdapter protocol normalization & safety', () => {
  it('sorts, deduplicates, and filters invalid OHLCV candles from REST payloads', () => {
    const out = normalizeTwelveDataCandles([
      { timestampMs: 1_765_612_860_000, open: '105', high: '110', low: '102', close: '108' },
      { timestampMs: 1_765_612_800_000, open: '100', high: '106', low: '99', close: '105', volume: '42' },
      { timestampMs: 1_765_612_800_000, open: '100', high: '107', low: '99', close: '105.5', volume: '45' }, // dedupe latest
      { timestampMs: 1_765_612_920_000, open: 'NaN', high: '10', low: '5', close: '8' }, // invalid -> dropped
      { timestampMs: 1_765_612_980_000, open: '10', high: '5', low: '20', close: '8' }, // high < low -> dropped
    ]);
    expect(out).toHaveLength(2);
    expect(out[0]!.timestampMs).toBe(1_765_612_800_000);
    expect(out[0]!.close).toBe(105.5);
    expect(out[0]!.volume).toBe(45);
    expect(out[1]!.timestampMs).toBe(1_765_612_860_000);
    expect(out[1]!.volume).toBeUndefined();
  });

  it('converts Unix seconds to UTC ms, NEVER sums cumulative day_volume as tick size, and NEVER invents sequenceId', () => {
    const parsed = parseTwelveDataPriceEvent({
      event: 'price',
      symbol: 'BTC/USD',
      exchange: 'Binance',
      type: 'Digital Currency',
      timestamp: 1797156420,
      price: 47992.59,
      day_volume: 1234567,
    });
    expect(parsed).not.toBeNull();
    expect(parsed!.exchange).toBe('Binance');
    expect(parsed!.update.kind).toBe('tick');
    if (parsed!.update.kind === 'tick') {
      expect(parsed!.update.timestampMs).toBe(1797156420 * 1000);
      expect(parsed!.update.price).toBe(47992.59);
      expect(parsed!.update.size).toBeUndefined();
      expect(parsed!.update.sequenceId).toBeUndefined();
    }
  });

  it('rejects malformed price events and unsupported 1s historical timeframe requests', async () => {
    expect(parseTwelveDataPriceEvent({ event: 'price', symbol: 'BTC/USD', price: -5, timestamp: 1797156420 })).toBeNull();
    expect(parseTwelveDataPriceEvent({ event: 'heartbeat' })).toBeNull();

    const adapter = new TwelveDataAdapter();
    await expect(adapter.fetchHistory({ symbol: 'BTC/USD', timeframe: '1s' })).rejects.toThrow(/not supported/);
  });
});
