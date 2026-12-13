# APEX Engine — Autonomous Build Progress

## Batch 1 — Research, Architecture & Foundation (Completed)
- **Commit:** `60efafeaf80f30f262c5a97576fd99f167916b89` (`main`)
- **Delivered:** Competitive research (6 libraries + Mobbin), architecture & Flutter portability plan, engineering ADRs, product spec, design system, test plan, strict TS + Vite + Vitest setup, compiler-enforced zero-DOM `tsconfig.core.json`, pure core data contracts, minimal shell.
- **Evidence:** `typecheck:core` PASS, `typecheck` PASS, `test` 6/6 PASS, `build` PASS.

## Batch 2 — Portable Core Engine (Completed)
- **Delivered:** `SeriesStore` (sorted/bounded storage, replace/prepend, explicit event identity deduplication, older-tick close protection, out-of-order quarantine/backfill, authoritative corrections, binary-search queries), `aggregateCandles`, `TimeScale`, `PriceScale` (linear/log/pct), `ViewportManager` (cursor-anchored zoom, prepend stability, live-edge tracking), `IntegrityTracker` (3-state gap classification), `analyzeRange` (`schemaVersion: "1.0.0"`).
- **Evidence:** `typecheck:core` (ES2022 zero-DOM) PASS, `typecheck` PASS, `test` 25/25 PASS (4 files), `build` PASS.

## Batch 3 — Custom Canvas 2D Renderer, Interactions & Terminal UI (Completed)
- **Commit:** Pending commit below
- **Delivered:** Dual-layer High-DPI `CanvasChartRenderer` (base + overlay, dirty-flag `rAF` scheduling, visible-range-only candlestick & line rendering, volume, dynamic axes, live price line/badge, crosshair, range selection overlay, integrity gap bands), `ChartInteractionController` (pan, cursor-anchored wheel zoom, price-axis drag/double-click reset, 2-finger touch pinch/pan, Shift+Drag range select, keyboard shortcuts, `AbortController` teardown), `createChart()` public API (`ApexChartHandle`), graphite-black terminal UI verified on desktop (1440x900) and mobile (390x844) screenshots.
- **Evidence:** `typecheck:core` PASS, `typecheck` PASS, `test` 25/25 PASS, `build` PASS (17.89 kB gzipped JS).

## Batch 4 — Real-Time Market Infrastructure (Completed)
- **Delivered:** `MarketFeedManager` (history/live race-condition buffering & replay, `AbortController` + monotonic session token request cancellation, bounded exponential reconnect backoff, post-reconnect backfill reconciliation, stale-connection watchdog, rate-limit pacing, full teardown), `SyntheticFaultAdapter` (clearly labelled deterministic synthetic stream with genuine duplicate, out-of-order, historical correction, disconnect/recover, and stale-stream fault injection). Official Twelve Data protocol remains cleanly decoupled until live credentials/spec are provided.
- **Evidence:** `typecheck:core` PASS, `typecheck` PASS, `test` 29/29 PASS (5 files), `build` PASS.

## Batch 5 — Two Signature Innovations (Completed)
- **Delivered:** Integrated **Data Integrity Lens** (visual gap bands on Canvas, click-to-focus gap list, reverse-chronological event timeline, genuine Fault Simulation Lab injecting duplicate/out-of-order/correction/disconnect+backfill/stale-stream faults through the real engine pipeline) and **Intelligent Range Inspector** (Shift+Drag / toggle / Analyze Visible Viewport, return, max drawdown with peak & trough UTC timestamps, unannualized log-return realized volatility, high/low, coverage %, quality warning pills, expandable versioned JSON v1.0.0 preview & Copy AI-Agent JSON).
- **Evidence:** `typecheck:core` PASS, `typecheck` PASS, `test` 29/29 PASS, `build` PASS (20.62 kB gzipped JS).

## Batch 6 — Developer Experience, Examples & Portability Docs (Completed)
- **Delivered:** `docs/API_REFERENCE.md` (with honest browser encapsulation boundary), `docs/ANALYTICS_SCHEMA.md` (versioned JSON `1.0.0` schema & warning codes), `docs/FLUTTER_PORTABILITY.md` (1:1 Dart/Flutter module & `CustomPainter` translation map), working examples (`examples/vanilla-js/index.html`, `examples/typescript/basic.ts`, `examples/multi-instance/index.html`), and automated `tests/api/lifecycle.test.ts` verifying 50x repeated `createChart()`/`destroy()` cycles, zero DOM/global leaks, idempotent teardown, and multi-instance isolation.
- **Evidence:** `typecheck:core` PASS, `typecheck` PASS, `test` 31/31 PASS (6 files), `build` PASS.

## Batch 7 — Engineering Quality, Benchmarks, CI & Security Audit (Completed)
- **Delivered:** Reproducible core benchmark suite (`scripts/benchmark.ts`, `npm run benchmark`) verified at 1k / 10k / 100k candles + 10k live tick bursts (`docs/BENCHMARKS.md`), GitHub Actions CI workflow (`.github/workflows/ci.yml`), zero-runtime-dependency & zero-secret audit.
- **Evidence:** `typecheck:core` PASS, `typecheck` PASS, `test` 31/31 PASS (6 files), `build` PASS (20.62 kB gzipped JS), `benchmark` PASS (100k bars loaded in 27.68 ms, 10k live ticks in 13.44 ms).

## Batch 8 — Visual Polish, Demo Readiness & Final Verification (Completed)
- **Delivered:** Visual inspection at desktop (`1440×900`) and mobile (`390×844`) — caught and fixed mobile right-axis horizontal overflow so all price labels render cleanly unclipped; authored `docs/DEMO_AND_JUDGING.md` (3-minute demo flow + judging Q&A); updated `README.md` with complete docs index and verified metrics; started live preview server for interactive verification.
- **Evidence:** `typecheck:core` PASS, `typecheck` PASS, `test` 31/31 PASS (6 files), `build` PASS (20.62 kB gzipped JS / 2.15 kB gzipped CSS), `benchmark` PASS, desktop & mobile screenshots visually verified.
## Batch 9 — Competition-Grade Audit, Real Browser Benchmarks & Vercel Production Verification (Completed)
- **Phase A (Strict Technical Audit & Fixes):** Found and fixed 6 real bugs:
  1. Active-bar historical correction / snapshot previously reset `lastTickTimestampMs` to bar-open time, letting delayed ticks overwrite `close`.
  2. Stale historical corrections with lower `revision` could overwrite newer revisions.
  3. `#seenEventOrder.shift()` was O(N) per tick past `maxSeenEventIds`; replaced with O(1) `Set` FIFO eviction (halving dedupe memory).
  4. `createChart.setSeries()` previously preserved stale integrity counters, crosshair, and `selectedRange` across symbol switches.
  5. `createChart.pushUpdate()` previously accepted symbol-mismatched events; now rejects with explicit `invalid_payload` integrity event.
  6. Empty `setHistory([])` left phantom crosshair; now clears cleanly.
  - Added `tests/core/adversarial.test.ts` (7 adversarial tests including hand-verified reference math) + symbol-mismatch/reset test in `tests/api/lifecycle.test.ts` → **39/39 tests PASS** across 7 suites.
- **Phase B (Real Browser Performance Lab & Diagnostics):** Added zero-allocation 120-frame Canvas 2D paint telemetry (`chart.getDiagnostics()`) + compact **Diag** inspector tab + `scripts/browser-bench.mjs` (Chrome DevTools Protocol). Measured live on `https://apex-engine-ie3a.vercel.app/` (`Chrome/156`, 2× DPR): `first-paint: 312 ms`, `FCP: 388 ms`, pan/zoom `rAF p50: 16.7 ms` / `p95: 16.8 ms`, Canvas paint `p50: 0.30 ms`, `0` console/page errors, `0` global leaks.
- **Phase C & D (Visual Refinement & Signature Features):** Caught and fixed first-click UX bug on Integrity Lens / Range Inspector buttons; added 5-question **Selected Event Breakdown** (what happened, when UTC, affected data, recovery, uncertainty); verified screenshots across `1920×1080`, `1440×900`, `1280×720`, `768×1024` tablet, and `390×844` mobile (`0 px` overflow).
- **Phase E & F (Production Deployment):** Verified Vercel auto-deploy on `https://apex-engine-ie3a.vercel.app/` (`HTTP/2 200`, live `DUP 1 · OOO 1 · CORR 1` fault injection & Range Inspector JSON verified in production). Official Twelve Data adapter remains cleanly decoupled in `src/feeds/` pending live credentials.

## Batch 10 — Competitive Differentiation, Replay Lab, OHLC Decimation & Public API Playground (Completed)
- **Baseline Tag:** `batch-9-stable` pinned to `d46af12` and pushed before Batch 10 changes.
- **10A — Comparative Range Intelligence (`a2f38c4`):** Added pure deterministic `compareRanges()` (`src/core/analytics.ts`, `RangeComparisonResult` schema `1.0.0`, `ApexChartHandle.compareRanges()`), explicitly separating percentage-point deltas (`pp`) from absolute deltas, computing base-100 normalized endpoints, emitting compatibility warnings (`EMPTY_RANGE_*`, `TIMEFRAME_MISMATCH`, `SYMBOL_MISMATCH`, `DURATION_MISMATCH`, `INCOMPLETE_COVERAGE_*`, `INTEGRITY_WARNINGS_PRESENT`), optional **Pin as Range A** / **Compare B vs Pinned A** + **Copy Compare JSON** UI in Range Inspector, and hand-calculated tests (`tests/core/comparative-analytics.test.ts`).
- **10B — Deterministic Market Replay & Recovery Lab (`6cba5f3`):** Added `MarketReplayController` (`src/feeds/replay-controller.ts`) with Play/Pause/Restart/Step +1/Timeline Scrubber/1x–5x–20x speed, strict mode separation (`SIMULATED REPLAY` vs `SIMULATED STREAM`), zero future data leakage (strict `[0, cursor)` slicing on every seek/step), controlled duplicate/delayed/missing-interval/disconnect-recover fault scenarios through the real engine, full timer/listener teardown on `destroy()`, and tests (`tests/feeds/replay-controller.test.ts`).
- **10C — Adaptive OHLC-Preserving Viewport Decimation (`7276940`):** Added pure zero-DOM `decimateCandlesOhlc()` (`src/core/aggregation.ts`) preserving exact first `open`, highest `high`, lowest `low`, last `close`, and `volume` sum (never averaging extremes), wired into `CanvasChartRenderer` with an explicit `VISUAL AGG · Nx OHLC` badge only when active while keeping analytics strictly on full underlying bars (`tests/core/ohlc-decimation.test.ts`).
- **10D — Interactive Developer Playground (`c64c472` + solid-backdrop visual fix):** Added **API Lab** (`src/app/playground.ts`) exercising only the real public `createChart()` API with 2 independent chart instances side-by-side, live `UpdateReceipt` / `getRangeAnalysis()` / `getDataQuality()` console, `destroy()` & recreate lifecycle demo, and copyable TypeScript & Vanilla JS snippets. Caught and fixed a transparent CSS token bug during live Vercel screenshot inspection.
- **Live Production Verification (`https://apex-engine-ie3a.vercel.app/`, `Chrome/156`, 2× DPR):**
  - **Tests:** `45/45 PASS` across 10 suites (`typecheck:core` ES2022 zero-DOM PASS, `typecheck` PASS, `build` `27.54 kB` gzipped JS / `2.15 kB` gzipped CSS, `0` runtime dependencies).
  - **Extended Sustained Pan + Zoom `rAF` (193 samples):** `p50: 16.7 ms` (~60 FPS), `p95: 16.7 ms` (~60 FPS), `p99: 16.8 ms` (~60 FPS).
  - **Core Scale (`npm run benchmark`):** `100k` bars load `29.74 ms`, `1,000×` visible slice `47.13 ms`, `10k` live ticks `6.37 ms`.
  - **Security & Mobile:** `0` console errors, `0` page errors, `0` global leaks (`window.*apex*`), `0 px` mobile horizontal overflow (`390×844`).

## Batch 11 — Official Twelve Data Live Integration & Secure Gateway (Completed)
- **Phase 1 (Official Protocol Verification):** Verified authenticated REST `https://api.twelvedata.com/time_series` (`HTTP 200`, `Authorization: apikey`, `api-credits-request: 1`, `api-credits-left: 609`, `BTC/USD` on `Binance`) and WebSocket `wss://ws.twelvedata.com/v1/quotes/price` (`subscribe-status: ok`, genuine live `price` events in Unix seconds).
- **Phase 2 (Secure Server-Side Gateway):** Added zero-dependency `server/gateway.mjs` (`npm run gateway`) keeping `TWELVE_DATA_API_KEY` strictly server-side, enforcing symbol/timeframe allowlists, bounded `outputsize` (`1..500`), 20s TTL REST caching + 1.5s upstream pacing, single shared upstream WS connection with 10s heartbeats, sanitized errors, and clean `SIGINT`/`SIGTERM` shutdown.
- **Phase 3–5 (`TwelveDataAdapter` & Live Terminal Mode):** Added `src/feeds/twelve-data-adapter.ts` (`tests/feeds/twelve-data-adapter.test.ts`), never summing cumulative `day_volume` as per-tick volume, never fabricating `sequenceId`s or `1s` historical bars, and wired explicit **Connect Live / Switch to Sim** mode into `src/app/main.ts` (`LIVE — TWELVE DATA · Binance`, `1s` disabled in live mode, synthetic fault lab isolated & disabled in live mode, zero silent fallback).
- **Phase 6–7 (Real Authenticated E2E & Security Audit):** Verified in real Chrome (`scripts/verify-live-twelvedata.mjs`): `181` live Binance `BTC/USD` bars (`100.0%` coverage), `Subscribe Ack: OK`, `14` genuine live price events in `15.0 s` (`0.93 events/sec`), live `1m→5m` timeframe switch, `0` console/page errors, and **`0` secret leaks** across all `11` browser network requests, `dist/`, and `dist-sdk/`. **58/58 tests PASS** across 14 suites.

## Batch 12 — Final Competition Readiness (`v1.0.0-rc1`)
- **12A (Sustained 10-Min Live Twelve Data Verification):** Ran `615.8 s` (`10.26 min`) continuous authenticated Chrome session (`scripts/sustained-live-session.mjs`): **`597` genuine events** (`0.969/s`), `36,566` `rAF` samples (**`p50: 16.7 ms` / `p95: 16.7 ms` / `p99: 16.8 ms`**), Canvas paint `p50: 0.50 ms` / `p99: 3.20 ms`, live pan/zoom/crosshair/range/TF switching, **`1` API credit** consumed (`609 → 608`), and verified real upstream Twelve Data WebSocket drop (`SIGUSR2` → `RECONNECTING` → `CONNECTED` + backfill, `0` errors, `0` secret leaks).
- **12B (Judge-Accessible Gateway Hardening):** Added optional `APEX_JUDGE_TOKEN` auth (`401`/`403`), `APEX_IDLE_SHUTDOWN_MS`, and `30 req/min` per-IP rate limiting to `server/gateway.mjs`; documented online & local demo architecture in `docs/LIVE_DEMO_ARCHITECTURE.md` (external live access intentionally NOT activated pending provider permission).
- **12C–12E (UX Polish, Adversarial Audit & Submission Package):** Tightened `.apex-topbar` spacing in `src/app/styles.css` to reclaim vertical chart area on `1440×900`; added 5 adversarial regression tests in `tests/feeds/batch12-adversarial.test.ts` (**63/63 tests PASS**, 15 suites); updated `README.md`, `docs/DEMO_AND_JUDGING.md`, and `docs/BENCHMARKS.md`; tagged `v1.0.0-rc1`.
