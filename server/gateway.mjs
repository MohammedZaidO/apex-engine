/**
 * APEX Engine — Secure Server-Side Twelve Data Market-Data Gateway
 * Zero external dependencies (Node 22 native http, crypto, fetch, WebSocket).
 *
 * Security guarantees:
 * - TWELVE_DATA_API_KEY stays strictly in server process.env; NEVER sent to browsers, logs, or errors.
 * - Strict symbol & timeframe allowlists (no open proxy).
 * - Bounded historical outputsize (1..500), TTL caching, and quota-aware upstream pacing.
 * - Single shared upstream Twelve Data WebSocket connection with 10s heartbeats & clean teardown.
 */
import http from 'node:http';
import crypto from 'node:crypto';

const PORT = Number(process.env.APEX_GATEWAY_PORT || 8787);
const HOST = process.env.APEX_GATEWAY_HOST || '127.0.0.1';
const API_KEY = (process.env.TWELVE_DATA_API_KEY || '').trim();
const JUDGE_TOKEN = (process.env.APEX_JUDGE_TOKEN || '').trim();
const IDLE_SHUTDOWN_MS = Number(process.env.APEX_IDLE_SHUTDOWN_MS || 0);
const RATE_LIMIT_MAX_PER_MIN = Number(process.env.APEX_RATE_LIMIT_PER_MIN || 30);

const ALLOWED_SYMBOLS = new Set([
  'BTC/USD',
  'ETH/USD',
  'SOL/USD',
  'EUR/USD',
  'XAU/USD',
  'AAPL',
]);

/** Official Twelve Data REST intervals (1s intentionally omitted — never fabricate 1s history from 1m). */
const TIMEFRAME_TO_INTERVAL = {
  '1m': '1min',
  '5m': '5min',
  '15m': '15min',
  '1h': '1h',
  '1d': '1day',
};

const CACHE_TTL_MS = 20_000;
const MIN_UPSTREAM_INTERVAL_MS = 1_500;
const HEARTBEAT_INTERVAL_MS = 10_000;
const MAX_OUTPUTSIZE = 500;

const historyCache = new Map();
const ipRequestWindow = new Map();
let lastUpstreamRestMs = 0;
let lastActivityMs = Date.now();
let upstreamDropCount = 0;
let lastQuotaInfo = { creditsUsed: null, creditsLeft: null };

function checkClientRateLimit(ip) {
  const now = Date.now();
  const list = (ipRequestWindow.get(ip) || []).filter((t) => now - t < 60_000);
  if (list.length >= RATE_LIMIT_MAX_PER_MIN) return false;
  list.push(now);
  ipRequestWindow.set(ip, list);
  return true;
}

function isAuthorizedJudgeRequest(req, reqUrl) {
  if (!JUDGE_TOKEN) return true;
  const auth = req.headers.authorization || '';
  if (auth === `Bearer ${JUDGE_TOKEN}`) return true;
  if (reqUrl.searchParams.get('token') === JUDGE_TOKEN) return true;
  return false;
}

/** RFC 6455 unmasked text frame encoder for server -> browser messages. */
function encodeWsTextFrame(text) {
  const payload = Buffer.from(text, 'utf8');
  const len = payload.length;
  if (len < 126) {
    return Buffer.concat([Buffer.from([0x81, len]), payload]);
  }
  if (len < 65536) {
    const hdr = Buffer.alloc(4);
    hdr[0] = 0x81;
    hdr[1] = 126;
    hdr.writeUInt16BE(len, 2);
    return Buffer.concat([hdr, payload]);
  }
  const hdr = Buffer.alloc(10);
  hdr[0] = 0x81;
  hdr[1] = 127;
  hdr.writeBigUInt64BE(BigInt(len), 2);
  return Buffer.concat([hdr, payload]);
}

/** RFC 6455 masked client frame decoder (text/close/ping). */
function decodeClientFrames(buffer, onText, onClose) {
  let offset = 0;
  while (offset + 2 <= buffer.length) {
    const b0 = buffer[offset];
    const b1 = buffer[offset + 1];
    const opcode = b0 & 0x0f;
    const masked = (b1 & 0x80) !== 0;
    let payloadLen = b1 & 0x7f;
    let hdrLen = 2;

    if (payloadLen === 126) {
      if (offset + 4 > buffer.length) break;
      payloadLen = buffer.readUInt16BE(offset + 2);
      hdrLen = 4;
    } else if (payloadLen === 127) {
      if (offset + 10 > buffer.length) break;
      payloadLen = Number(buffer.readBigUInt64BE(offset + 2));
      hdrLen = 10;
    }

    const maskLen = masked ? 4 : 0;
    const totalLen = hdrLen + maskLen + payloadLen;
    if (offset + totalLen > buffer.length) break;

    const payloadStart = offset + hdrLen + maskLen;
    const payload = Buffer.alloc(payloadLen);
    if (masked) {
      const mask = buffer.subarray(offset + hdrLen, payloadStart);
      for (let i = 0; i < payloadLen; i++) {
        payload[i] = buffer[payloadStart + i] ^ mask[i & 3];
      }
    } else {
      buffer.copy(payload, 0, payloadStart, payloadStart + payloadLen);
    }

    offset += totalLen;
    if (opcode === 0x8) {
      onClose();
    } else if (opcode === 0x1) {
      onText(payload.toString('utf8'));
    }
  }
  return buffer.subarray(offset);
}

function sanitizeError(err) {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.replace(/apikey=[^&\s]+/gi, 'apikey=REDACTED');
}

function isAllowedOrigin(origin) {
  if (!origin) return true;
  return /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
}

function parseUtcDatetimeMs(dt) {
  if (typeof dt !== 'string' || !dt.trim()) return null;
  const iso = dt.includes(' ') ? `${dt.replace(' ', 'T')}Z` : `${dt}T00:00:00Z`;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

function normalizeRestValues(values) {
  if (!Array.isArray(values)) return [];
  const byTs = new Map();
  for (const row of values) {
    const timestampMs = parseUtcDatetimeMs(row.datetime);
    const open = Number(row.open);
    const high = Number(row.high);
    const low = Number(row.low);
    const close = Number(row.close);
    if (
      timestampMs === null ||
      !Number.isFinite(open) ||
      !Number.isFinite(high) ||
      !Number.isFinite(low) ||
      !Number.isFinite(close)
    ) {
      continue;
    }
    const candle = { timestampMs, open, high, low, close };
    if (row.volume !== undefined && row.volume !== null && row.volume !== '') {
      const vol = Number(row.volume);
      if (Number.isFinite(vol) && vol >= 0) {
        candle.volume = vol;
      }
    }
    byTs.set(timestampMs, candle);
  }
  return Array.from(byTs.values()).sort((a, b) => a.timestampMs - b.timestampMs);
}

// --- Single Shared Upstream Twelve Data WebSocket Manager ---
const clients = new Map(); // socket -> { symbols: Set<string>, rxBuf: Buffer }
let upstreamWs = null;
let upstreamState = 'disconnected';
let upstreamHeartbeatTimer = null;
let upstreamReconnectTimer = null;
let upstreamReconnectAttempt = 0;
let shuttingDown = false;
const subscribedUpstreamSymbols = new Set();

function broadcastToSubscribers(symbol, payloadObj) {
  const frame = encodeWsTextFrame(JSON.stringify(payloadObj));
  for (const [sock, info] of clients.entries()) {
    if (!symbol || info.symbols.has(symbol)) {
      try {
        sock.write(frame);
      } catch {
        // Ignore broken pipe; close handler cleans up
      }
    }
  }
}

function getDesiredSymbols() {
  const desired = new Set();
  for (const info of clients.values()) {
    for (const s of info.symbols) desired.add(s);
  }
  return desired;
}

function syncUpstreamSubscriptions() {
  if (!upstreamWs || upstreamWs.readyState !== WebSocket.OPEN) return;
  const desired = getDesiredSymbols();
  const toSub = [];
  const toUnsub = [];

  for (const s of desired) {
    if (!subscribedUpstreamSymbols.has(s)) toSub.push(s);
  }
  for (const s of subscribedUpstreamSymbols) {
    if (!desired.has(s)) toUnsub.push(s);
  }

  if (toSub.length > 0) {
    upstreamWs.send(JSON.stringify({ action: 'subscribe', params: { symbols: toSub.join(',') } }));
    for (const s of toSub) subscribedUpstreamSymbols.add(s);
  }
  if (toUnsub.length > 0) {
    upstreamWs.send(JSON.stringify({ action: 'unsubscribe', params: { symbols: toUnsub.join(',') } }));
    for (const s of toUnsub) subscribedUpstreamSymbols.delete(s);
  }
}

function ensureUpstreamWs() {
  if (shuttingDown || !API_KEY) return;
  if (upstreamWs && (upstreamWs.readyState === WebSocket.OPEN || upstreamWs.readyState === WebSocket.CONNECTING)) {
    return;
  }

  upstreamState = 'connecting';
  const ws = new WebSocket(`wss://ws.twelvedata.com/v1/quotes/price?apikey=${encodeURIComponent(API_KEY)}`);
  upstreamWs = ws;

  ws.addEventListener('open', () => {
    upstreamState = 'connected';
    upstreamReconnectAttempt = 0;
    subscribedUpstreamSymbols.clear();
    broadcastToSubscribers(null, { event: 'gateway-status', state: 'connected' });
    syncUpstreamSubscriptions();

    if (upstreamHeartbeatTimer) clearInterval(upstreamHeartbeatTimer);
    upstreamHeartbeatTimer = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ action: 'heartbeat' }));
      }
    }, HEARTBEAT_INTERVAL_MS);
  });

  ws.addEventListener('message', (ev) => {
    try {
      const msg = JSON.parse(String(ev.data));
      if (msg.event === 'subscribe-status') {
        broadcastToSubscribers(null, {
          event: 'subscribe-status',
          status: msg.status,
          success: msg.success ?? [],
          fails: msg.fails ?? null,
        });
      } else if (msg.event === 'price' && typeof msg.symbol === 'string') {
        const price = Number(msg.price);
        const tsSec = Number(msg.timestamp);
        if (!Number.isFinite(price) || !Number.isFinite(tsSec)) return;
        // NOTE: day_volume (if present) is cumulative daily volume, NOT per-tick volume.
        // Forward it explicitly as dayVolume (never as per-tick trade size).
        broadcastToSubscribers(msg.symbol, {
          event: 'price',
          symbol: msg.symbol,
          exchange: typeof msg.exchange === 'string' ? msg.exchange : undefined,
          type: typeof msg.type === 'string' ? msg.type : undefined,
          timestampMs: Math.round(tsSec * 1000),
          price,
          dayVolume: msg.day_volume !== undefined ? Number(msg.day_volume) : undefined,
        });
      }
    } catch {
      // Ignore malformed upstream frame
    }
  });

  ws.addEventListener('close', () => {
    if (upstreamHeartbeatTimer) {
      clearInterval(upstreamHeartbeatTimer);
      upstreamHeartbeatTimer = null;
    }
    if (upstreamWs === ws) upstreamWs = null;
    subscribedUpstreamSymbols.clear();
    upstreamState = 'disconnected';
    broadcastToSubscribers(null, { event: 'gateway-status', state: 'disconnected' });

    if (!shuttingDown && clients.size > 0) {
      const delay = Math.min(15_000, 1_000 * Math.pow(2, Math.min(upstreamReconnectAttempt++, 5)));
      upstreamReconnectTimer = setTimeout(() => {
        upstreamReconnectTimer = null;
        ensureUpstreamWs();
      }, delay);
    }
  });

  ws.addEventListener('error', () => {
    // Error followed by close event; never log URL/key
  });
}

async function handleHistoryRequest(reqUrl, res) {
  if (!API_KEY) {
    res.writeHead(503, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'error', message: 'TWELVE_DATA_API_KEY is not configured on gateway.' }));
    return;
  }

  const symbol = (reqUrl.searchParams.get('symbol') || '').trim();
  const timeframe = (reqUrl.searchParams.get('timeframe') || '1m').trim();
  const rawLimit = Number(reqUrl.searchParams.get('outputsize') || 180);
  const outputsize = Math.max(1, Math.min(MAX_OUTPUTSIZE, Number.isFinite(rawLimit) ? Math.floor(rawLimit) : 180));

  if (!ALLOWED_SYMBOLS.has(symbol)) {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'error', message: 'Unsupported symbol.' }));
    return;
  }

  const interval = TIMEFRAME_TO_INTERVAL[timeframe];
  if (!interval) {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'error', message: `Unsupported historical timeframe: ${timeframe}` }));
    return;
  }

  const cacheKey = `${symbol}|${interval}|${outputsize}`;
  const cached = historyCache.get(cacheKey);
  if (cached && Date.now() - cached.atMs < CACHE_TTL_MS) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ...cached.payload, cached: true }));
    return;
  }

  // Quota-aware upstream pacing
  const elapsed = Date.now() - lastUpstreamRestMs;
  if (elapsed < MIN_UPSTREAM_INTERVAL_MS) {
    await new Promise((r) => setTimeout(r, MIN_UPSTREAM_INTERVAL_MS - elapsed));
  }
  lastUpstreamRestMs = Date.now();

  try {
    const upstreamUrl = new URL('https://api.twelvedata.com/time_series');
    upstreamUrl.searchParams.set('symbol', symbol);
    upstreamUrl.searchParams.set('interval', interval);
    upstreamUrl.searchParams.set('outputsize', String(outputsize));
    upstreamUrl.searchParams.set('timezone', 'UTC');

    const upstreamRes = await fetch(upstreamUrl.toString(), {
      headers: { Authorization: `apikey ${API_KEY}` },
    });
    const body = await upstreamRes.json();

    if (!upstreamRes.ok || body.status === 'error') {
      const code = upstreamRes.status === 429 || body.code === 429 ? 429 : 502;
      res.writeHead(code, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          status: 'error',
          code: body.code ?? upstreamRes.status,
          message: sanitizeError(body.message || 'Upstream Twelve Data error'),
        }),
      );
      return;
    }

    const candles = normalizeRestValues(body.values);
    const payload = {
      status: 'ok',
      cached: false,
      meta: {
        symbol: body.meta?.symbol ?? symbol,
        exchange: body.meta?.exchange ?? 'Twelve Data',
        interval: body.meta?.interval ?? interval,
        type: body.meta?.type ?? 'Unknown',
      },
      candles,
      quota: {
        creditsUsed: upstreamRes.headers.get('api-credits-used'),
        creditsLeft: upstreamRes.headers.get('api-credits-left'),
      },
    };
    lastQuotaInfo = payload.quota;
    historyCache.set(cacheKey, { atMs: Date.now(), payload });

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(payload));
  } catch (err) {
    res.writeHead(502, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'error', message: sanitizeError(err) }));
  }
}

const server = http.createServer((req, res) => {
  const origin = req.headers.origin;
  if (origin && isAllowedOrigin(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  }
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const reqUrl = new URL(req.url || '/', `http://${HOST}:${PORT}`);
  lastActivityMs = Date.now();

  if (req.method === 'GET' && reqUrl.pathname === '/api/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        ok: true,
        provider: 'twelvedata',
        configured: Boolean(API_KEY),
        judgeTokenRequired: Boolean(JUDGE_TOKEN),
        upstreamWsState: upstreamState,
        upstreamDropCount,
        activeClients: clients.size,
        cachedEntries: historyCache.size,
        lastQuota: lastQuotaInfo,
        allowedSymbols: Array.from(ALLOWED_SYMBOLS),
        supportedTimeframes: Object.keys(TIMEFRAME_TO_INTERVAL),
      }),
    );
    return;
  }

  if (!isAuthorizedJudgeRequest(req, reqUrl)) {
    res.writeHead(401, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'error', message: 'Unauthorized' }));
    return;
  }

  if (!checkClientRateLimit(req.socket.remoteAddress || 'local')) {
    res.writeHead(429, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'error', message: 'Gateway rate limit exceeded' }));
    return;
  }

  if (req.method === 'GET' && reqUrl.pathname === '/api/symbols') {
    const q = (reqUrl.searchParams.get('q') ?? '').trim().slice(0, 32);
    if (!q || !API_KEY) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok', data: [] }));
      return;
    }
    const cacheKey = `sym:${q.toLowerCase()}`;
    const cached = historyCache.get(cacheKey);
    if (cached && Date.now() - cached.fetchedAtMs < 60_000) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok', data: cached.payload }));
      return;
    }
    try {
      const upstream = await fetch(
        `https://api.twelvedata.com/symbol_search?symbol=${encodeURIComponent(q)}&outputsize=8`,
        { headers: { Authorization: `apikey ${API_KEY}` } },
      );
      const body = await upstream.json();
      const rows = Array.isArray(body.data)
        ? body.data.slice(0, 8).map((r) => ({
            symbol: String(r.symbol ?? ''),
            name: String(r.instrument_name ?? r.symbol ?? ''),
            exchange: String(r.exchange ?? 'Unknown'),
            type: String(r.instrument_type ?? ''),
            currency: String(r.currency ?? ''),
          }))
        : [];
      historyCache.set(cacheKey, { fetchedAtMs: Date.now(), payload: rows });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok', data: rows }));
    } catch {
      res.writeHead(502, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'error', data: [] }));
    }
    return;
  }

  if (req.method === 'GET' && reqUrl.pathname === '/api/history') {
    void handleHistoryRequest(reqUrl, res);
    return;
  }

  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ status: 'error', message: 'Not found' }));
});

server.on('upgrade', (req, socket) => {
  const origin = req.headers.origin;
  const reqUrl = new URL(req.url || '/', `http://${HOST}:${PORT}`);
  if (
    reqUrl.pathname !== '/ws/quotes' ||
    !isAllowedOrigin(origin) ||
    !API_KEY ||
    !isAuthorizedJudgeRequest(req, reqUrl)
  ) {
    socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
    socket.destroy();
    return;
  }

  const key = req.headers['sec-websocket-key'];
  if (!key) {
    socket.destroy();
    return;
  }
  const accept = crypto
    .createHash('sha1')
    .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
    .digest('base64');

  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
  );

  const clientInfo = { symbols: new Set(), rxBuf: Buffer.alloc(0) };
  clients.set(socket, clientInfo);
  ensureUpstreamWs();

  if (upstreamState === 'connected') {
    socket.write(encodeWsTextFrame(JSON.stringify({ event: 'gateway-status', state: 'connected' })));
  }

  socket.on('data', (chunk) => {
    clientInfo.rxBuf = decodeClientFrames(
      Buffer.concat([clientInfo.rxBuf, chunk]),
      (text) => {
        try {
          const msg = JSON.parse(text);
          if (msg.action === 'subscribe' && typeof msg.symbol === 'string' && ALLOWED_SYMBOLS.has(msg.symbol)) {
            clientInfo.symbols.add(msg.symbol);
            syncUpstreamSubscriptions();
          } else if (msg.action === 'unsubscribe' && typeof msg.symbol === 'string') {
            clientInfo.symbols.delete(msg.symbol);
            syncUpstreamSubscriptions();
          }
        } catch {
          // Ignore malformed client message
        }
      },
      () => {
        socket.destroy();
      },
    );
  });

  const cleanup = () => {
    clients.delete(socket);
    syncUpstreamSubscriptions();
  };
  socket.on('close', cleanup);
  socket.on('error', cleanup);
});

function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  if (upstreamHeartbeatTimer) clearInterval(upstreamHeartbeatTimer);
  if (upstreamReconnectTimer) clearTimeout(upstreamReconnectTimer);
  if (upstreamWs) {
    try {
      upstreamWs.close();
    } catch {
      // ignore
    }
    upstreamWs = null;
  }
  for (const sock of clients.keys()) {
    sock.destroy();
  }
  clients.clear();
  server.close(() => process.exit(0));
}

// Controlled upstream drop hook (SIGUSR2 — not SIGUSR1 which Node reserves for inspector)
process.on('SIGUSR2', () => {
  if (upstreamWs) {
    upstreamDropCount++;
    try {
      upstreamWs.close();
    } catch {
      // ignore
    }
  }
});

// Optional automatic idle shutdown for temporary judge-demo sessions
const idleTimer =
  IDLE_SHUTDOWN_MS > 0
    ? setInterval(() => {
        if (clients.size === 0 && Date.now() - lastActivityMs >= IDLE_SHUTDOWN_MS) {
          console.log('[apex-gateway] Idle shutdown triggered.');
          shutdown();
        }
      }, Math.min(30_000, Math.max(5_000, Math.floor(IDLE_SHUTDOWN_MS / 2))))
    : null;

process.on('SIGINT', () => {
  if (idleTimer) clearInterval(idleTimer);
  shutdown();
});
process.on('SIGTERM', () => {
  if (idleTimer) clearInterval(idleTimer);
  shutdown();
});

server.listen(PORT, HOST, () => {
  console.log(`[apex-gateway] Listening on http://${HOST}:${PORT} (configured=${Boolean(API_KEY)})`);
});
