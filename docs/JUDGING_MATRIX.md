# APEX Engine — Official Judging Alignment Matrix & Decision Log

## 1. Requirement-by-Requirement Compliance Matrix

| Requirement | Status | Primary Source Files | Verification / Evidence | Demo Step | Known Limitations |
| --- | --- | --- | --- | --- | --- |
| **Zero third-party charting libs & zero runtime deps** | Complete | `package.json`, `src/renderer/canvas-renderer.ts` | `package.json` has `0` runtime `dependencies`; custom Canvas 2D renderer | Inspect `package.json` & DevTools network (`21.08 kB` gz SDK) | None |
| **Standalone reusable SDK (ESM, UMD, `.d.ts`, exports)** | Complete | `src/sdk.ts`, `vite.sdk.config.ts`, `tsconfig.sdk.json`, `package.json` | `npm run build:sdk` PASS; `scripts/verify-sdk-consumer.mjs` PASS in Chrome + external `tsc` (UMD, ESM, TS, iframe, multi-instance, hidden+resize, 20× churn) | Open `examples/sdk-standalone/index.html` or run `npm run build:sdk` | Kept `private: true` (not published to npm per submission policy) |
| **Framework-agnostic public API & full `destroy()`** | Complete | `src/api/types.ts`, `src/api/create-chart.ts` | `tests/api/lifecycle.test.ts` (50× create/destroy, idempotent teardown, multi-instance isolation); live **API Lab** in production | Click **API Lab** in topbar → run steps 1–8 (`Destroy & Recreate`) | Lifecycle tests verify owned resource teardown, not host-app closure GC |
| **Compiler-enforced portable core (Flutter/Dart path)** | Complete (TS verified) | `tsconfig.core.json`, `src/core/*`, `docs/FLUTTER_PORTABILITY.md`, `tests/fixtures/portable-core-fixtures.json` | `npm run typecheck:core` (`lib: ["ES2022"]`, no DOM) PASS; `tests/core/portable-fixtures.test.ts` PASS | Run `npm run typecheck:core` & inspect `tests/fixtures/portable-core-fixtures.json` | `dart` SDK is not installed on this VM; Dart implementation is mapped & fixture-ready, not executed here |
| **Real-time feed resilience & fault handling** | Complete | `src/feeds/feed-manager.ts`, `src/core/series-store.ts` | `tests/feeds/feed-manager.test.ts`, `tests/feeds/feed-manager-adversarial.test.ts`, `tests/feeds/websocket-transport.test.ts` (real local RFC 6455 WS server) | Click **Integrity Lens** → inject Duplicate / Out-of-Order / Correction / Disconnect+Backfill | Official Twelve Data live credentials pending; synthetic stream clearly labelled `SIMULATED STREAM` |
| **Interactive Canvas 2D UX (pan, zoom, crosshair, touch, scales)** | Complete | `src/renderer/canvas-renderer.ts`, `src/interaction/controller.ts`, `src/core/viewport.ts` | Live Chrome `rAF` `p50: 16.7 ms` / `p95: 16.8 ms` / `p99: 16.8 ms` (189 samples); `0 px` mobile overflow (`390×844`) | Drag to pan, scroll to cursor-anchored zoom, switch Lin/Log/% & Candles/Line | None |
| **Signature 1: Data Integrity Lens + Replay Lab** | Complete | `src/core/integrity.ts`, `src/feeds/replay-controller.ts`, `src/app/main.ts` | `tests/core/integrity-analytics.test.ts`, `tests/feeds/replay-controller.test.ts` (zero future leakage), verified in live Vercel production | Click **Integrity Lens** → click a gap/event for 5-question breakdown → **Enter Replay** | Without exchange holiday calendar metadata, closed-market gaps default honestly to `unknown_coverage` |
| **Signature 2: Intelligent Range Inspector + Range A/B Comparison** | Complete | `src/core/analytics.ts`, `src/core/contracts/analytics.ts`, `src/app/main.ts` | `tests/core/adversarial.test.ts`, `tests/core/comparative-analytics.test.ts` (hand-calculated reference math), verified in live Vercel production | Click **Range Inspector** → **Analyze Visible** → **Pin as Range A** → **Copy Compare JSON** | Strictly descriptive statistics (no forecasts or trading advice) |
| **Adaptive OHLC-preserving rendering** | Complete | `src/core/aggregation.ts`, `src/renderer/canvas-renderer.ts` | `tests/core/ohlc-decimation.test.ts` (verifies exact first open, extreme high/low, last close, volume sum) | Zoom out heavily on dense datasets; `VISUAL AGG · Nx OHLC` badge appears only when active | Visual decimation applies to candlesticks only; analytics always run on full underlying bars |
| **Production deployment & CI** | Complete | `.github/workflows/ci.yml`, `https://apex-engine-ie3a.vercel.app/` | `55/55` Vitest tests PASS across 13 suites; Vercel `HTTP/2 200`; `0` console/page errors; `0` global leaks | Open [apex-engine-ie3a.vercel.app](https://apex-engine-ie3a.vercel.app/) | Official Twelve Data REST/WS adapter ready to wire once credentials arrive |

---

## 2. Concise Engineering Decision Log

1. **Custom Dual-Layer Canvas 2D vs. SVG / WebGL**
   - *Decision:* Native dual-layer Canvas 2D (base series layer + overlay crosshair/selection layer) with dirty-flag `rAF` coalescing.
   - *Why:* SVG hits DOM node bottlenecks past ~1k candles; WebGL adds shader/text-crispness complexity disproportionate to 2D financial charts. Dual-layer Canvas 2D keeps crosshair hover paint sub-millisecond (`p50: 0.30 ms`) without redrawing candlesticks.
2. **Compiler-Enforced Zero-DOM Core (`tsconfig.core.json`) vs. Convention-Only Separation**
   - *Decision:* Enforce `lib: ["ES2022"]` with no `DOM` types on `src/core/`.
   - *Why:* Convention-only separation drifts under hackathon pressure; compiler enforcement guarantees any accidental `window` or Canvas reference in core fails CI immediately.
3. **Real Bugs Found & Fixed During Independent Audits (Batches 9–10)**
   - *Active-bar correction watermark bug:* Historical corrections previously reset `lastTickTimestampMs` to bar-open time; fixed in `SeriesStore` so delayed ticks still cannot overwrite newer closes.
   - *Dedupe eviction complexity:* Replaced O(N) `Array.shift()` with O(1) `Set` FIFO eviction in `SeriesStore`.
   - *Backfill `AbortController` leak & silent buffer drop:* Hardened `MarketFeedManager` to track every in-flight request in `#inFlightRequests`, trigger authoritative backfill reconciliation on pending-buffer overflow, gate watermark advancement on `UpdateReceipt.status`, and guard initial WebSocket connect from firing a spurious recovery backfill (caught directly by the real local RFC 6455 WebSocket test).
   - *Transparent API Playground overlay:* Caught via live Vercel screenshot inspection (`var(--apex-bg)` mismatch) and fixed with explicit design-system hex tokens.
4. **Honest Competitive Positioning**
   - APEX Engine draws inspiration from established financial charting tools (such as TradingView's Date & Price Range tool and Canvas 2D ergonomics) and focuses specifically on **data-integrity transparency**, **deterministic versioned JSON range analytics**, **out-of-order/reconnect resilience**, and a **compiler-enforced portable core** — without claiming broad feature parity with mature commercial platforms.
