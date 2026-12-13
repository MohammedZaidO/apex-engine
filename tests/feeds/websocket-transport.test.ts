// @ts-expect-error Node builtin used only in Vitest Node environment
import http from 'node:http';
// @ts-expect-error Node builtin used only in Vitest Node environment
import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { MarketFeedManager } from '../../src/feeds/feed-manager.ts';
import type { MarketFeedAdapter } from '../../src/feeds/index.ts';
import { SeriesStore } from '../../src/core/series-store.ts';
import type { ApexChartHandle } from '../../src/api/types.ts';
import type {
  Candle,
  FeedConnectionState,
  MarketUpdateEvent,
  SeriesDescriptor,
  Timeframe,
} from '../../src/core/index.ts';

interface MinimalSocket {
  write(data: string | Uint8Array): void;
  destroy(): void;
  on(event: string, listener: () => void): void;
}

/** Minimal RFC 6455 server frame encoder for unmasked text frames (zero external deps). */
function encodeWsTextFrame(text: string): Uint8Array {
  const payload = new TextEncoder().encode(text);
  const len = payload.length;
  if (len < 126) {
    const out = new Uint8Array(2 + len);
    out[0] = 0x81;
    out[1] = len;
    out.set(payload, 2);
    return out;
  }
  const out = new Uint8Array(4 + len);
  out[0] = 0x81;
  out[1] = 126;
  out[2] = (len >> 8) & 0xff;
  out[3] = len & 0xff;
  out.set(payload, 4);
  return out;
}

function startLocalWebSocketServer(): Promise<{
  url: string;
  sendJson: (obj: unknown) => void;
  dropAllClients: () => void;
  getConnectionCount: () => number;
  close: () => Promise<void>;
}> {
  return new Promise((resolve) => {
    const sockets = new Set<MinimalSocket>();
    let connectionCount = 0;

    const server = http.createServer(
      (_req: unknown, res: { writeHead(code: number): void; end(): void }) => {
        res.writeHead(404);
        res.end();
      },
    );

    server.on('upgrade', (req: { headers: Record<string, string | undefined> }, socket: MinimalSocket) => {
      const key = req.headers['sec-websocket-key'];
      if (!key) {
        socket.destroy();
        return;
      }
      const accept: string = crypto
        .createHash('sha1')
        .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
        .digest('base64');

      socket.write(
        'HTTP/1.1 101 Switching Protocols\r\n' +
          'Upgrade: websocket\r\n' +
          'Connection: Upgrade\r\n' +
          `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
      );
      connectionCount++;
      sockets.add(socket);
      socket.on('close', () => sockets.delete(socket));
      socket.on('error', () => sockets.delete(socket));
    });

    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port?: number } | null;
      const port = addr?.port ?? 0;
      resolve({
        url: `ws://127.0.0.1:${port}`,
        sendJson: (obj) => {
          const frame = encodeWsTextFrame(JSON.stringify(obj));
          for (const s of sockets) s.write(frame);
        },
        dropAllClients: () => {
          for (const s of Array.from(sockets)) {
            s.destroy();
            sockets.delete(s);
          }
        },
        getConnectionCount: () => connectionCount,
        close: () =>
          new Promise<void>((done) => {
            for (const s of sockets) s.destroy();
            sockets.clear();
            server.close(() => done());
          }),
      });
    });
  });
}

describe('Priority 1 — Real Transport-Level WebSocket Feed Integration', () => {
  it('streams live ticks over real local RFC 6455 WebSocket, recovers from abrupt TCP drop with backfill, and cleans up on destroy()', async () => {
    const wsServer = await startLocalWebSocketServer();
    const store = new SeriesStore({ timeframe: '1m' });
    const T0 = 1_765_612_800_000;
    let backfillCalls = 0;

    const chart = {
      setSeries: () => {},
      setTimeframe: (tf: Timeframe) => store.setTimeframe(tf),
      setHistory: (bars: readonly Candle[], opts?: { mode?: 'replace' | 'prepend'; timeframe?: Timeframe }) =>
        store.setHistory(bars, opts).receipt,
      pushUpdate: (ev: MarketUpdateEvent) => store.pushUpdate(ev).receipt,
      setConnectionState: (_s: FeedConnectionState) => {},
      setEmptyStateMessage: () => {},
    } as unknown as ApexChartHandle;

    let activeWs: WebSocket | null = null;
    const wsAdapter: MarketFeedAdapter = {
      fetchHistory: async ({ range }) => {
        if (range) {
          backfillCalls++;
          return [
            { timestampMs: T0 + 60_000, open: 102, high: 108, low: 101, close: 107, volume: 25 },
          ];
        }
        return [{ timestampMs: T0, open: 100, high: 104, low: 98, close: 102, volume: 15 }];
      },
      subscribe: (_sym, _tf, handlers) => {
        const ws = new WebSocket(wsServer.url);
        activeWs = ws;
        ws.addEventListener('open', () => handlers.onConnectionStateChange('connected'));
        ws.addEventListener('close', () => handlers.onConnectionStateChange('disconnected'));
        ws.addEventListener('message', (ev) => {
          const parsed = JSON.parse(String(ev.data)) as MarketUpdateEvent;
          handlers.onUpdate(parsed);
        });
        return () => {
          ws.close();
          if (activeWs === ws) activeWs = null;
        };
      },
      disconnect: () => {
        activeWs?.close();
        activeWs = null;
      },
    };

    const mgr = new MarketFeedManager(chart, wsAdapter, {
      baseReconnectDelayMs: 60,
      maxReconnectDelayMs: 200,
    });

    try {
      const desc: SeriesDescriptor = { id: 'btc-usd', symbol: 'BTC/USD', assetClass: 'crypto', pricePrecision: 2 };
      await mgr.connect(desc, '1m');

      // Wait for real WS handshake over TCP
      await new Promise((r) => setTimeout(r, 120));
      expect(wsServer.getConnectionCount()).toBe(1);

      // Push real WS frame over TCP
      wsServer.sendJson({
        kind: 'tick',
        symbol: 'BTC/USD',
        timestampMs: T0 + 10_000,
        price: 105.5,
        size: 3,
        sequenceId: 'ws-real-1',
      });
      await new Promise((r) => setTimeout(r, 80));
      expect(store.getAllCandles()[store.length - 1]?.close).toBe(105.5);

      // Abruptly sever the TCP socket -> MarketFeedManager must reconnect + backfill!
      wsServer.dropAllClients();
      await new Promise((r) => setTimeout(r, 320));

      expect(wsServer.getConnectionCount()).toBeGreaterThanOrEqual(2);
      expect(backfillCalls).toBeGreaterThanOrEqual(1);
      expect(store.length).toBe(2);
      expect(store.getAllCandles()[store.length - 1]?.close).toBe(107);
    } finally {
      mgr.destroy();
      await wsServer.close();
    }
  });
});
