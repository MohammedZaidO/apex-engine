# APEX Engine — 3-Minute Live Demo Script & Technical Q&A

## 3-Minute Live Demonstration Script

### 0:00 – 0:30 · Architecture, Zero Dependencies & Standalone SDK
- Open `package.json` (`0` runtime dependencies) and `tsconfig.core.json` (`"lib": ["ES2022"]`, zero DOM).
- Note the standalone SDK (`npm run build:sdk`): **`21.08 kB` gzipped ESM / `17.89 kB` gzipped UMD**, full `.d.ts` declarations, verified in an isolated external consumer project (`scripts/verify-sdk-consumer.mjs`).

### 0:30 – 1:15 · Official Twelve Data Live Integration (`LIVE — TWELVE DATA · Binance`)
- Run `TWELVE_DATA_API_KEY="<key>" npm run gateway` + `npm run dev`, open `http://localhost:5173/?mode=live`.
- Point out the emerald **`LIVE — TWELVE DATA · Binance`** badge, real-time candles updating smoothly, `Subscribe Ack: OK`, and zero API keys in browser DevTools Network requests (all requests go strictly to `127.0.0.1:8787`).
- Pan, cursor-anchored wheel zoom, inspect OHLCV crosshair, switch `1m → 5m`, and point out that `1s` is honestly disabled in live mode (never fabricated from `1m` bars) and synthetic fault injection is isolated/disabled in live mode.

### 1:15 – 2:00 · Signature #1 — Data Integrity Lens & Deterministic Replay Lab
- Switch explicitly to `SIMULATED STREAM` (never silent!) and click **Integrity Lens** (`I`).
- Inject **Duplicate**, **Out-of-Order**, **Correction**, and **Disconnect + Backfill** faults — click any event/gap to show the 5-question plain-English **Selected Event Breakdown**.
- Click **Enter Replay** to demonstrate zero-leakage deterministic timeline scrubbing (`SIMULATED REPLAY`, `1× / 5× / 20×`).

### 2:00 – 2:40 · Signature #2 — Intelligent Range Inspector + Comparative Range Intelligence (`A vs B`)
- Click **Range Inspector** (`R`) → **Analyze Visible Viewport** (or `Shift+Drag`).
- Show deterministic return, max drawdown with exact UTC peak/trough timestamps, unannualized realized volatility, coverage ratio, and warning pills.
- Click **Pin as Range A**, select a second window, and show **Range B vs Pinned A** (`pp` vs absolute deltas, compatibility warnings) + **Copy Compare JSON** (`schemaVersion: "1.0.0"`).

### 2:40 – 3:00 · Interactive Developer Playground (`API Lab`) & Wrap-Up
- Click **API Lab** in the top bar: demonstrate two isolated `createChart()` instances running side-by-side using only the public API, live `UpdateReceipt` logs, and **Destroy & Recreate** teardown.

---

## Extended Technical Q&A Guide

1. **Why build a custom Canvas 2D renderer instead of wrapping Lightweight Charts or ECharts?**
   Wrapping a library surrenders control over tick reconciliation, gap classification, OHLC-preserving decimation, and Flutter/Dart portability. A two-layer DPR-aware native Canvas 2D renderer over a zero-DOM core delivers `~60 FPS` (`p50: 16.7 ms` / `p99: 16.8 ms`), `21.08 kB` gzipped SDK size, and a clean 1:1 `CustomPainter` migration path.

2. **How do you keep Twelve Data API keys secure?**
   `TWELVE_DATA_API_KEY` lives exclusively in `server/gateway.mjs` (Node server process). Zero `VITE_` secret variables exist; automated security audits verify zero occurrences of the key or `apikey=` in all browser network requests, `dist/`, `dist-sdk/`, and source maps. The gateway also enforces symbol/timeframe allowlists, bounded `outputsize` (`1..500`), `20s` TTL REST caching, `1.5s` upstream pacing, `30 req/min` rate limiting, optional `APEX_JUDGE_TOKEN` auth, and single shared upstream WebSocket connection.

3. **How do you handle Twelve Data's `day_volume` and missing trade `sequenceId` honestly?**
   Twelve Data's `day_volume` is cumulative daily volume, NOT individual trade size — `TwelveDataAdapter` never sums `day_volume` as per-tick volume; live volume reconciles via authoritative historical candles. Similarly, we never fabricate `sequenceId`s; `SeriesStore` uses fingerprint deduplication and transparently reports its limitation.

4. **How do you prevent out-of-order ticks or historical backfills from corrupting live candles?**
   Each bar tracks `lastTickTimestampMs` (preserved across active-bar corrections). Older delayed ticks within the active bar can expand `high`/`low` without ever overwriting a newer `close`; late ticks for closed bars are quarantined as `out_of_order`; stale revisions with lower `revision` numbers are rejected.

5. **How does `MarketFeedManager` handle history/live race conditions and reconnects?**
   Live subscription starts while history loads; incoming live ticks buffer up to `maxPendingLiveBuffer` (reporting explicit overflow via `onBufferOverflow` rather than silent drops), then reconcile cleanly after history loads. Every in-flight `AbortController` is tracked and aborted on symbol switch, `stop()`, or `destroy()`. On reconnect, recovery watermarks advance only on `accepted`/`corrected` receipts and backfills are paced through `#respectRateLimit()`.

6. **How is Flutter/Dart portability enforced rather than merely claimed?**
   `npm run typecheck:core` compiles `src/core/` with `"lib": ["ES2022"]` and zero DOM/browser types — any accidental `window` or `CanvasRenderingContext2D` reference fails CI. Shared language-agnostic JSON vectors in `tests/fixtures/portable-core-fixtures.json` lock coordinate math, `1m→5m` aggregation, delayed-tick protection, and range analytics for cross-language parity.

7. **How does `destroy()` ensure clean SPA lifecycle management?**
   Verified by `tests/api/lifecycle.test.ts` (50× create/destroy churn) and `scripts/verify-sdk-consumer.mjs` (20× external consumer churn): `destroy()` disconnects `ResizeObserver`, aborts all DOM listeners via `AbortController`, cancels `rAF`, zeros canvas backing stores, clears private `#bars` state, and removes injected DOM wrappers idempotently.
