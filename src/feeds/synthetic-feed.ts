import { TIMEFRAME_MS } from '../core/index.ts';
import type {
  Candle,
  EpochMs,
  FeedConnectionState,
  MarketUpdateEvent,
  SeriesDescriptor,
  TimeRange,
  Timeframe,
} from '../core/index.ts';

export interface SyntheticInstrument {
  readonly descriptor: SeriesDescriptor;
  readonly basePrice: number;
  readonly volatilityPerBar: number;
  readonly seed: number;
}

export const SYNTHETIC_INSTRUMENTS: readonly SyntheticInstrument[] = [
  {
    descriptor: {
      id: 'sim-btc-usd',
      symbol: 'BTC/USD',
      exchange: 'SIMULATED',
      currency: 'USD',
      assetClass: 'crypto',
      pricePrecision: 2,
      calendar: { continuous24x7: true },
    },
    basePrice: 94_250,
    volatilityPerBar: 0.0022,
    seed: 42_101,
  },
  {
    descriptor: {
      id: 'sim-aapl',
      symbol: 'AAPL',
      exchange: 'SIMULATED',
      currency: 'USD',
      assetClass: 'equity',
      pricePrecision: 2,
      calendar: {
        continuous24x7: false,
        sessions: [
          { dayOfWeekUtc: 1, openMinuteUtc: 870, closeMinuteUtc: 1260 },
          { dayOfWeekUtc: 2, openMinuteUtc: 870, closeMinuteUtc: 1260 },
          { dayOfWeekUtc: 3, openMinuteUtc: 870, closeMinuteUtc: 1260 },
          { dayOfWeekUtc: 4, openMinuteUtc: 870, closeMinuteUtc: 1260 },
          { dayOfWeekUtc: 5, openMinuteUtc: 870, closeMinuteUtc: 1260 },
        ],
      },
    },
    basePrice: 228.4,
    volatilityPerBar: 0.0014,
    seed: 13_337,
  },
  {
    descriptor: {
      id: 'sim-eur-usd',
      symbol: 'EUR/USD',
      exchange: 'SIMULATED',
      currency: 'USD',
      assetClass: 'forex',
      pricePrecision: 4,
    },
    basePrice: 1.0842,
    volatilityPerBar: 0.0005,
    seed: 88_901,
  },
];

/**
 * Deterministic Mulberry32 PRNG so synthetic market streams and tests are 100% reproducible.
 */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function roundToPrecision(val: number, precision: number): number {
  const factor = Math.pow(10, precision);
  return Math.round(val * factor) / factor;
}

/**
 * Generates deterministic, clearly labelled synthetic OHLCV history.
 * Never presented as real market data.
 */
export function generateSyntheticHistory(params: {
  readonly instrument: SyntheticInstrument;
  readonly timeframe: Timeframe;
  readonly barCount: number;
  readonly endTimestampMs: EpochMs;
  readonly includeDemoGap?: boolean;
}): Candle[] {
  const { instrument, timeframe, barCount, endTimestampMs, includeDemoGap = false } = params;
  const intervalMs = TIMEFRAME_MS[timeframe];
  const alignedEnd = Math.floor(endTimestampMs / intervalMs) * intervalMs;
  const startMs = alignedEnd - (barCount - 1) * intervalMs;
  const precision = instrument.descriptor.pricePrecision ?? 2;
  const rand = mulberry32(instrument.seed + intervalMs);

  const candles: Candle[] = [];
  let price = instrument.basePrice;
  const gapStartIdx = includeDemoGap ? Math.floor(barCount * 0.68) : -1;

  for (let i = 0; i < barCount; i++) {
    const ts = startMs + i * intervalMs;
    const drift = (rand() - 0.495) * instrument.volatilityPerBar * 2;
    const open = roundToPrecision(price, precision);
    const close = roundToPrecision(Math.max(0.0001, open * (1 + drift)), precision);
    const wickUp = rand() * instrument.volatilityPerBar * open;
    const wickDown = rand() * instrument.volatilityPerBar * open;
    const high = roundToPrecision(Math.max(open, close) + wickUp, precision);
    const low = roundToPrecision(Math.max(0.0001, Math.min(open, close) - wickDown), precision);
    const volume = Math.round(40 + rand() * 480);

    price = close;

    // Optional deterministic 3-bar gap to exercise Data Integrity Lens honestly
    if (includeDemoGap && i >= gapStartIdx && i < gapStartIdx + 3) {
      continue;
    }

    candles.push({ timestampMs: ts, open, high, low, close, volume });
  }

  return candles;
}

export interface SyntheticStreamHandlers {
  readonly onUpdate: (event: MarketUpdateEvent) => void;
  readonly onConnectionStateChange: (state: FeedConnectionState) => void;
}

export class SyntheticMarketFeed {
  #instrument: SyntheticInstrument;
  #timeframe: Timeframe;
  #lastPrice: number;
  #seq = 0;
  #rand: () => number;
  #timerId: ReturnType<typeof setInterval> | null = null;
  #handlers: SyntheticStreamHandlers | null = null;
  #tickIntervalMs: number;
  #paused = false;

  constructor(instrument: SyntheticInstrument, timeframe: Timeframe, tickIntervalMs = 1_000) {
    this.#instrument = instrument;
    this.#timeframe = timeframe;
    this.#lastPrice = instrument.basePrice;
    this.#tickIntervalMs = tickIntervalMs;
    this.#rand = mulberry32(instrument.seed ^ 0x9e3779b9);
  }

  get instrument(): SyntheticInstrument {
    return this.#instrument;
  }

  get timeframe(): Timeframe {
    return this.#timeframe;
  }

  get lastPrice(): number {
    return this.#lastPrice;
  }

  fetchHistory(barCount = 240, includeDemoGap = true): Candle[] {
    const history = generateSyntheticHistory({
      instrument: this.#instrument,
      timeframe: this.#timeframe,
      barCount,
      endTimestampMs: Date.now(),
      includeDemoGap,
    });
    const last = history[history.length - 1];
    if (last) {
      this.#lastPrice = last.close;
    }
    return history;
  }

  start(handlers: SyntheticStreamHandlers): () => void {
    this.stop();
    this.#handlers = handlers;
    this.#paused = false;
    handlers.onConnectionStateChange('connected');

    this.#timerId = setInterval(() => {
      if (this.#paused || !this.#handlers) return;
      const tick = this.nextTick(Date.now());
      this.#handlers.onUpdate(tick);
    }, this.#tickIntervalMs);

    return () => this.stop();
  }

  nextTick(nowMs: EpochMs): MarketUpdateEvent {
    const precision = this.#instrument.descriptor.pricePrecision ?? 2;
    const step = (this.#rand() - 0.498) * this.#instrument.volatilityPerBar * 0.65;
    this.#lastPrice = roundToPrecision(Math.max(0.0001, this.#lastPrice * (1 + step)), precision);
    this.#seq++;
    return {
      kind: 'tick',
      symbol: this.#instrument.descriptor.symbol,
      timestampMs: nowMs,
      price: this.#lastPrice,
      size: Math.round(1 + this.#rand() * 18),
      sequenceId: `sim-${this.#instrument.descriptor.id}-${this.#seq}`,
      receivedAtMs: nowMs,
    };
  }

  setPaused(paused: boolean): void {
    this.#paused = paused;
  }

  stop(): void {
    if (this.#timerId !== null) {
      clearInterval(this.#timerId);
      this.#timerId = null;
    }
    this.#handlers = null;
  }
}

export type { TimeRange };
