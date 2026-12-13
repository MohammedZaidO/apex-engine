import type {
  Candle,
  EpochMs,
  FeedConnectionState,
  MarketUpdateEvent,
  TimeRange,
  Timeframe,
} from '../core/index.ts';
import type { MarketFeedAdapter } from './index.ts';

export const TWELVE_DATA_SUPPORTED_TIMEFRAMES: readonly Timeframe[] = [
  '1m',
  '5m',
  '15m',
  '1h',
  '1d',
];

export interface TwelveDataLiveMetadata {
  readonly exchange: string | null;
  readonly instrumentType: string | null;
  readonly lastProviderEventMs: EpochMs | null;
  readonly lastSubscribeAck: 'pending' | 'ok' | 'error';
  readonly receivedPriceEvents: number;
}

export interface TwelveDataAdapterOptions {
  /** Base HTTP URL of the secure server-side gateway (default: http://127.0.0.1:8787). */
  readonly gatewayHttpUrl?: string;
  /** Base WS URL of the secure server-side gateway (default: ws://127.0.0.1:8787). */
  readonly gatewayWsUrl?: string;
  readonly onMetadataChange?: (meta: TwelveDataLiveMetadata) => void;
}

/**
 * Pure parser for Twelve Data / gateway REST candle payloads.
 * Validates finite OHLCV numbers, deduplicates by timestampMs, and sorts ascending.
 */
export function normalizeTwelveDataCandles(rawCandles: unknown): Candle[] {
  if (!Array.isArray(rawCandles)) return [];
  const byTs = new Map<number, Candle>();
  for (let i = 0; i < rawCandles.length; i++) {
    const row = rawCandles[i] as Record<string, unknown> | null;
    if (!row || typeof row !== 'object') continue;
    const timestampMs = Number(row.timestampMs);
    const open = Number(row.open);
    const high = Number(row.high);
    const low = Number(row.low);
    const close = Number(row.close);
    if (
      !Number.isFinite(timestampMs) ||
      !Number.isFinite(open) ||
      !Number.isFinite(high) ||
      !Number.isFinite(low) ||
      !Number.isFinite(close) ||
      high < low
    ) {
      continue;
    }
    const base: Candle =
      row.volume !== undefined && Number.isFinite(Number(row.volume)) && Number(row.volume) >= 0
        ? { timestampMs, open, high, low, close, volume: Number(row.volume) }
        : { timestampMs, open, high, low, close };
    byTs.set(timestampMs, base);
  }
  return Array.from(byTs.values()).sort((a, b) => a.timestampMs - b.timestampMs);
}

/**
 * Pure parser for a Twelve Data price message forwarded by the secure gateway.
 *
 * IMPORTANT VOLUME & IDENTITY HONESTY:
 * - Twelve Data `day_volume` is cumulative daily volume, NOT individual trade size.
 *   We NEVER pass `day_volume` as per-tick `size`; live tick volume is left undefined
 *   and reconciled authoritatively via historical candles.
 * - Twelve Data price messages do not carry a per-trade `sequenceId`. We NEVER invent
 *   fake sequence IDs; duplicate detection relies on SeriesStore's fingerprint fallback
 *   (which honestly cannot distinguish two distinct trades with identical timestamp & price).
 */
export function parseTwelveDataPriceEvent(raw: unknown): {
  readonly update: MarketUpdateEvent;
  readonly exchange?: string;
  readonly instrumentType?: string;
} | null {
  if (!raw || typeof raw !== 'object') return null;
  const msg = raw as Record<string, unknown>;
  if (msg.event !== 'price' || typeof msg.symbol !== 'string') return null;

  const price = Number(msg.price);
  const timestampMs =
    msg.timestampMs !== undefined
      ? Number(msg.timestampMs)
      : msg.timestamp !== undefined
        ? Math.round(Number(msg.timestamp) * 1000)
        : Number.NaN;

  if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(timestampMs) || timestampMs <= 0) {
    return null;
  }

  return {
    update: {
      kind: 'tick',
      symbol: msg.symbol,
      timestampMs,
      price,
      // size intentionally omitted: never sum cumulative day_volume as per-tick size
      // sequenceId intentionally omitted: never fabricate provider trade IDs
    },
    ...(typeof msg.exchange === 'string' ? { exchange: msg.exchange } : {}),
    ...(typeof msg.type === 'string' ? { instrumentType: msg.type } : {}),
  };
}

/**
 * MarketFeedAdapter connecting strictly to APEX's secure server-side Twelve Data gateway.
 * Holds ZERO API keys or credentials in browser/client memory.
 */
export class TwelveDataAdapter implements MarketFeedAdapter {
  readonly #httpBase: string;
  readonly #wsBase: string;
  readonly #onMetadataChange: TwelveDataAdapterOptions['onMetadataChange'];

  #activeWs: WebSocket | null = null;
  #meta: TwelveDataLiveMetadata = {
    exchange: null,
    instrumentType: null,
    lastProviderEventMs: null,
    lastSubscribeAck: 'pending',
    receivedPriceEvents: 0,
  };

  constructor(options: TwelveDataAdapterOptions = {}) {
    this.#httpBase = (options.gatewayHttpUrl ?? 'http://127.0.0.1:8787').replace(/\/$/, '');
    this.#wsBase = (options.gatewayWsUrl ?? 'ws://127.0.0.1:8787').replace(/\/$/, '');
    this.#onMetadataChange = options.onMetadataChange;
  }

  getMetadata(): TwelveDataLiveMetadata {
    return { ...this.#meta };
  }

  async checkGatewayHealth(signal?: AbortSignal): Promise<{ ok: boolean; configured: boolean }> {
    try {
      const res = await fetch(`${this.#httpBase}/api/health`, signal ? { signal } : undefined);
      if (!res.ok) return { ok: false, configured: false };
      const data = (await res.json()) as { ok?: boolean; configured?: boolean };
      return { ok: Boolean(data.ok), configured: Boolean(data.configured) };
    } catch {
      return { ok: false, configured: false };
    }
  }

  async fetchHistory(params: {
    readonly symbol: string;
    readonly timeframe: Timeframe;
    readonly range?: TimeRange;
    readonly limit?: number;
    readonly signal?: AbortSignal;
  }): Promise<readonly Candle[]> {
    if (!TWELVE_DATA_SUPPORTED_TIMEFRAMES.includes(params.timeframe)) {
      throw new Error(
        `Timeframe "${params.timeframe}" is not supported by Twelve Data historical REST API (never fabricated from 1m data).`,
      );
    }

    const url = new URL(`${this.#httpBase}/api/history`);
    url.searchParams.set('symbol', params.symbol);
    url.searchParams.set('timeframe', params.timeframe);
    url.searchParams.set('outputsize', String(params.limit ?? 180));

    const res = await fetch(url.toString(), params.signal ? { signal: params.signal } : undefined);
    const body = (await res.json()) as {
      status?: string;
      message?: string;
      meta?: { exchange?: string; type?: string };
      candles?: unknown;
    };

    if (!res.ok || body.status === 'error') {
      throw new Error(body.message || `Gateway HTTP ${res.status}`);
    }

    if (body.meta?.exchange || body.meta?.type) {
      this.#updateMeta({
        exchange: body.meta.exchange ?? this.#meta.exchange,
        instrumentType: body.meta.type ?? this.#meta.instrumentType,
      });
    }

    return normalizeTwelveDataCandles(body.candles);
  }

  subscribe(
    symbol: string,
    _timeframe: Timeframe,
    handlers: {
      readonly onUpdate: (event: MarketUpdateEvent) => void;
      readonly onConnectionStateChange: (state: FeedConnectionState) => void;
      readonly onError?: (error: Error) => void;
    },
  ): () => void {
    this.disconnect();
    this.#updateMeta({ lastSubscribeAck: 'pending' });

    const ws = new WebSocket(`${this.#wsBase}/ws/quotes`);
    this.#activeWs = ws;
    let closedByClient = false;

    ws.addEventListener('open', () => {
      if (closedByClient) return;
      ws.send(JSON.stringify({ action: 'subscribe', symbol }));
      handlers.onConnectionStateChange('connected');
    });

    ws.addEventListener('message', (ev) => {
      if (closedByClient) return;
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(String(ev.data)) as Record<string, unknown>;
      } catch {
        return;
      }

      if (msg.event === 'subscribe-status') {
        const ok = msg.status === 'ok';
        const successList = Array.isArray(msg.success)
          ? (msg.success as Array<{ symbol?: string; exchange?: string; type?: string }>)
          : [];
        const matched = successList.find((s) => s.symbol === symbol);
        this.#updateMeta({
          lastSubscribeAck: ok && matched ? 'ok' : ok ? 'ok' : 'error',
          exchange: matched?.exchange ?? this.#meta.exchange,
          instrumentType: matched?.type ?? this.#meta.instrumentType,
        });
        return;
      }

      if (msg.event === 'gateway-status') {
        if (msg.state === 'connected') handlers.onConnectionStateChange('connected');
        else if (msg.state === 'disconnected') handlers.onConnectionStateChange('reconnecting');
        return;
      }

      const parsed = parseTwelveDataPriceEvent(msg);
      if (!parsed || parsed.update.symbol !== symbol) return;

      const ts = parsed.update.kind === 'tick' ? parsed.update.timestampMs : parsed.update.candle.timestampMs;
      this.#updateMeta({
        lastProviderEventMs: ts,
        receivedPriceEvents: this.#meta.receivedPriceEvents + 1,
        exchange: parsed.exchange ?? this.#meta.exchange,
        instrumentType: parsed.instrumentType ?? this.#meta.instrumentType,
      });
      handlers.onUpdate(parsed.update);
    });

    ws.addEventListener('close', () => {
      if (this.#activeWs === ws) this.#activeWs = null;
      if (!closedByClient) {
        handlers.onConnectionStateChange('disconnected');
      }
    });

    ws.addEventListener('error', () => {
      if (!closedByClient) {
        handlers.onError?.(new Error('Twelve Data gateway WebSocket error'));
      }
    });

    return () => {
      closedByClient = true;
      if (ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(JSON.stringify({ action: 'unsubscribe', symbol }));
        } catch {
          // ignore
        }
      }
      ws.close();
      if (this.#activeWs === ws) this.#activeWs = null;
    };
  }

  disconnect(): void {
    if (this.#activeWs) {
      try {
        this.#activeWs.close();
      } catch {
        // ignore
      }
      this.#activeWs = null;
    }
  }

  #updateMeta(patch: Partial<TwelveDataLiveMetadata>): void {
    this.#meta = { ...this.#meta, ...patch };
    this.#onMetadataChange?.(this.getMetadata());
  }
}
