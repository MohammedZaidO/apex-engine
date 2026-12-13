# APEX Engine — Judge-Accessible Live Demonstration Architecture

## 1. Public Production Demo (Always-On, Zero Redistribution Risk)
- **URL:** [https://apex-engine-ie3a.vercel.app/](https://apex-engine-ie3a.vercel.app/)
- **Available Modes:**
  - `SIMULATED STREAM` (deterministic real-time synthetic stream + genuine Fault Simulation Lab)
  - `SIMULATED REPLAY` (zero-leakage deterministic timeline scrubbing, 1×/5×/20×, fault scenarios)
  - `API Lab` (interactive multi-instance public `createChart()` SDK playground)
- **Why Simulated on Public Vercel:** Static edge/serverless deployments do not host persistent upstream WebSocket connections, and public redistribution of licensed Twelve Data quotes requires explicit provider permission. Keeping the public URL strictly simulated guarantees 100% compliance and 24/7 availability.

---

## 2. Primary Online Hackathon Live Demo (Local Persistent Gateway + Screen Share)

```
┌───────────────────────────┐     HTTP/WS (localhost)     ┌──────────────────────────────┐     HTTPS/WSS (Server-Only Key)     ┌───────────────────────┐
│  Browser (APEX Terminal)  │ ◄─────────────────────────► │  server/gateway.mjs (Node)   │ ◄─────────────────────────────────► │   Twelve Data API     │
│  ZERO API keys in client  │   /api/history, /ws/quotes  │  - TWELVE_DATA_API_KEY env   │  Authorization: apikey / ?apikey=   │  REST + WS Quotes     │
└───────────────────────────┘                             │  - Single shared upstream WS │                                     └───────────────────────┘
                                                          │  - Symbol/TF allowlists      │
                                                          │  - 20s TTL cache + 1.5s pace │
                                                          │  - 30 req/min rate limit     │
                                                          └──────────────────────────────┘
```

### Exact Local Live Startup Commands (2 Terminals)
```bash
# Terminal 1 — Secure server-side gateway (binds 127.0.0.1:8787)
TWELVE_DATA_API_KEY="<your-key>" npm run gateway

# Terminal 2 — Reference terminal
npm run dev
# Open http://localhost:5173/?mode=live (or click "Connect Live" in the top bar)
```

---

## 3. Optional Temporary Authenticated HTTPS/WSS Gateway (Pending Provider Permission)
> **Status:** **NOT activated externally.** Do not expose external live market-data access until Twelve Data hackathon data-display permissions are explicitly confirmed.

If Twelve Data confirms permission for a temporary judge-only remote live session, `server/gateway.mjs` is already hardened with zero additional paid infrastructure:
- **Restricted Judge Access:** Set `APEX_JUDGE_TOKEN="<random-32-byte-token>"` — all `/api/history` and `/ws/quotes` requests require `Authorization: Bearer <token>` or `?token=<token>` (returns `401`/`403` otherwise).
- **Automatic Idle Shutdown:** Set `APEX_IDLE_SHUTDOWN_MS=900000` (15 minutes) — cleanly closes upstream WebSocket and exits when zero clients are connected.
- **Abuse & Quota Protection:** Single shared upstream Twelve Data WebSocket, strict allowlists (`BTC/USD`, `ETH/USD`, `SOL/USD`, `EUR/USD`, `XAU/USD`, `AAPL`; `1m/5m/15m/1h/1d`), bounded `outputsize` (`1..500`), `20s` REST TTL cache, `1.5s` upstream pacing, and `30 req/min` per-IP rate limit.
- **Zero-Cost Tunnel Option (Only if Permitted):** Terminate TLS via a temporary Cloudflare Quick Tunnel (`cloudflared tunnel --url http://127.0.0.1:8787`) during the live judging slot and terminate immediately after judging.
