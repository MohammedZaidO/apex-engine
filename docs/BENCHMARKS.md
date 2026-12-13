# APEX Engine — Reconciled Performance Benchmarks

All measurements below are reproducible from this repository. Prior single-run discrepancies (e.g. `24.46 ms` vs `27.68 ms` for 100k bar load) reflected normal V8 JIT/GC variance across single runs; this document standardizes on **5 consecutive runs reporting median and `[min–max]` range**.

---

## 1. Core State Processing (Pure TypeScript, Zero DOM)

- **Command:** `for r in 1 2 3 4 5; do npm run -s benchmark; done` (`scripts/benchmark.ts`)
- **Environment:** `Node v22.24.0` · `linux x64`
- **Viewport width:** `1280 px` · **Actual visible bar count per frame:** `118` bars

| Dataset Size | Load `setHistory()` Median `[min–max]` | `1,000×` Visible Slice (`118` bars/frame) Median `[min–max]` | Full-Range `analyzeRange()` Median `[min–max]` | `10,000` Sequential Live Ticks Median `[min–max]` |
| --- | --- | --- | --- | --- |
| `1,000` bars | **`1.25 ms`** `[1.21–1.46]` | **`7.73 ms`** `[6.74–8.30]` (`~0.008 ms/frame`) | **`0.80 ms`** `[0.77–1.13]` (`1,000` obs) | **`14.61 ms`** `[13.91–16.23]` |
| `10,000` bars | **`8.59 ms`** `[8.17–9.23]` | **`8.01 ms`** `[7.85–8.97]` (`~0.008 ms/frame`) | **`4.90 ms`** `[3.20–5.82]` (`10,000` obs) | **`11.74 ms`** `[10.56–13.32]` |
| `100,000` bars | **`30.73 ms`** `[29.40–47.64]` | **`34.09 ms`** `[11.35–39.21]` (`~0.034 ms/frame`) | **`45.14 ms`** `[39.78–63.14]` (`100,000` obs) | **`5.87 ms`** `[5.21–7.28]` *(JIT-warmed)* |

---

## 2. Real Browser Rendering & Frame Intervals (Live Vercel Production)

- **Target URL:** `https://apex-engine-ie3a.vercel.app/`
- **Browser & Viewport:** `Chrome/156.0.8078.47` (`linux x64`) · `1440×900` · `2.00×` DPR
- **Scripts:** `scripts/browser-bench.mjs` & `scripts/batch10-prod-verify.mjs`

| Layer | Metric | Measured Result |
| --- | --- | --- |
| **Page Load** | First Paint / First Contentful Paint | `312 ms` / `388 ms` |
| **Canvas 2D Paint** (`77` visible bars, `2×` DPR) | `CanvasChartRenderer.getMetrics()` | `p50: 0.30 ms` · `p95: 13.80 ms` · `p99: 19.30 ms` |
| **Sustained Pan + Zoom `rAF`** (`189–193` samples) | Browser `requestAnimationFrame` interval | `p50: 16.7 ms` · `p95: 16.8 ms` · `p99: 16.8 ms` (~60 FPS) |
| **Mobile Layout (`390×844`)** | Horizontal overflow / Console & Page errors | `0 px` overflow · `0` console errors · `0` page errors |

---

## 3. Bundle Footprint (Zero Runtime Dependencies)

| Artifact | Raw Size | Gzipped Size | Notes |
| --- | --- | --- | --- |
| **Standalone SDK — ESM** (`dist-sdk/apex-engine.esm.js`) | `80.99 kB` | **`21.08 kB`** | Reusable library only; zero app UI |
| **Standalone SDK — UMD** (`dist-sdk/apex-engine.umd.js`) | `57.76 kB` | **`17.89 kB`** | Standalone `<script>` browser global `ApexEngine` |
| **Reference Terminal JS** (`dist/assets/index-*.js`) | `97.93 kB` | **`28.01 kB`** | Full terminal + Integrity Lens + Range A/B + Replay + API Lab |
| **Reference Terminal CSS** (`dist/assets/index-*.css`) | `8.43 kB` | **`2.15 kB`** | Graphite-black institutional theme |

---

## 4. Owned Resource Lifecycle & Honest Memory Scope

- **Instrumented Owned Resources:** `MarketFeedManager.getDiagnostics()` tracks `inFlightRequestCount`, `activeTimers.staleWatchdog`, and `activeTimers.reconnectTimer`. `ChartInteractionController` binds all DOM listeners via a single `AbortController`, `CanvasChartRenderer` cancels pending `rAF` IDs and disconnects `ResizeObserver`, and `MarketReplayController.destroy()` clears playback/recovery timers.
- **Automated Verification:** `tests/api/lifecycle.test.ts` runs `50×` `createChart()` / `destroy()` cycles (`0` leftover DOM nodes, `0` global `window` leaks); `scripts/verify-sdk-consumer.mjs` runs `20×` cycles in real Chrome (`0` leftover children).
- **Honest Limitation:** Passing lifecycle teardown tests verifies deterministic cleanup of APEX-owned DOM nodes, listeners, timers, observers, and `rAF` handles. It is **not** a mathematical proof of zero JS heap retention under arbitrary host-application closures or external GC timing; long-duration heap profiling (`performance.memory` / Chrome DevTools heap snapshots) should be run in host apps if multi-hour sessions are required.

---

## 5. Sustained 10-Minute Authenticated Twelve Data Live Session (Batch 12A)

Measured directly in real Chrome (`2.00×` DPR) against `dist/` + `server/gateway.mjs` connected to live Twelve Data REST + WebSocket (`BTC/USD · Binance`, `scripts/sustained-live-session.mjs`):

| Metric | Measured Result |
| --- | --- |
| Continuous Live Duration | **`615.8 s` (`10.26 minutes`)** |
| Genuine Twelve Data Price Events | **`597` events** (`0.969 events/sec`, `subscribe-status: ok`) |
| Sustained `rAF` Frame Intervals (`36,566` samples) | **`p50: 16.7 ms` (~60 FPS) · `p95: 16.7 ms` · `p99: 16.8 ms`** |
| Live Canvas 2D Paint (`92` visible bars, `2×` DPR) | **`p50: 0.50 ms` · `p95: 1.80 ms` · `p99: 3.20 ms` · Last Ingest: `0.100 ms`** |
| Live Interactions During Stream | Pan + Zoom (`PASS`), Crosshair (`PASS`), Range Selection (`PASS`), `1m→5m→1m` Switch (`PASS`) |
| Controlled Upstream WS Drop (`SIGUSR2`) | `upstreamDropCount: 1` · `CONNECTED → RECONNECTING → CONNECTED` (`subscribe-status: ok` + backfill) |
| JS Heap (`Performance.getMetrics`) | `1.54 MB → 3.90 MB` (`+2.36 MB` including 36,566-sample harness array; bounded) |
| API Credits Consumed (10+ min stream + TF switch) | **`1` credit** (`609 → 608` left; 20s TTL cache + shared upstream WS) |
| Security & Runtime Errors | **`0` secret leaks** (`11` browser requests) · **`0` console/page errors** |
