# APEX Engine — Technical Study Guide (Simple English) & Judge Q&A

## How APEX Engine Works in Plain English

Think of APEX Engine as **five clean, independent building blocks** stacked together:

1. **The Pure Math & Data Brain (`src/core/`):**
   - Stores candles in sorted time order (`src/core/series-store.ts`), converts timestamps and prices to pixel coordinates (`src/core/scales.ts`, `src/core/viewport.ts`), detects missing gaps and anomalies (`src/core/integrity.ts`), tracks how each candle was built (`src/core/provenance.ts`), and calculates descriptive range statistics (`src/core/analytics.ts`).
   - **Why it matters:** `tsconfig.core.json` compiles `src/core/` with **zero browser APIs** (`window`, `document`, `canvas` are banned by the TypeScript compiler). That means the exact same math and state logic can be ported 1:1 to Flutter/Dart (`docs/FLUTTER_PORTABILITY.md`, verified by `tests/fixtures/portable-core-fixtures.json`).

2. **The Two-Layer Canvas 2D Painter (`src/renderer/canvas-renderer.ts`):**
   - Draws candles, gridlines, axes, and gap bands on a **base canvas**, and draws the crosshair & range-selection box on a separate **overlay canvas** so moving your mouse never repaints the entire chart.
   - Coalesces rapid ticks to at most one paint per `requestAnimationFrame` (`~0.5 ms` paint time, `~60 FPS` sustained).
   - When zoomed out densely, `decimateCandlesOhlc()` (`src/core/aggregation.ts`) merges adjacent candles while keeping exact `open`, highest `high`, lowest `low`, and `close` — never averaging away wicks.

3. **The Interaction Layer (`src/interaction/controller.ts`):**
   - Handles mouse pan, cursor-anchored wheel zoom, touch pinch-zoom, `Shift+Drag` range selection, and keyboard shortcuts (`I`, `R`, `End`, `?`), binding all listeners through one `AbortController` so `destroy()` cleans up everything in one line.

4. **The Real-Time Feed & Secure Gateway (`src/feeds/` + `server/gateway.mjs`):**
   - `MarketFeedManager` (`src/feeds/feed-manager.ts`) buffers live ticks while history loads, cancels stale requests on fast symbol/timeframe switches, reconnects with exponential backoff, and backfills missing bars.
   - `server/gateway.mjs` holds `TWELVE_DATA_API_KEY` **strictly on the server**, shares one upstream Twelve Data WebSocket across clients with 10-second heartbeats, caches history for 20s, enforces symbol/timeframe allowlists, and never sends credentials to the browser.

5. **The Public SDK & Reference Terminal (`src/api/` + `src/app/`):**
   - `createChart(container, options)` (`src/api/create-chart.ts`) exposes a clean, framework-free handle (`ApexChartHandle`) packaged as standalone ESM (`23.61 kB` gz) and UMD (`20.02 kB` gz) bundles with `.d.ts` types and `0` runtime dependencies.

---

## Likely Judge Questions & Exact Source-File References

| Likely Judge Question | Concise Answer | Exact Source File |
| --- | --- | --- |
| **How do you prove `src/core/` is portable to Flutter/Dart?** | `npm run typecheck:core` compiles `src/core/` with `"lib": ["ES2022"]` and zero DOM types; shared JSON test vectors verify math parity. | `tsconfig.core.json`, `tests/fixtures/portable-core-fixtures.json`, `docs/FLUTTER_PORTABILITY.md` |
| **What happens if a delayed or duplicate tick arrives?** | Duplicates are dropped via `sequenceId` or payload fingerprint; delayed intrabar ticks can expand `high`/`low` without overwriting a newer `close`; closed-bar late ticks are quarantined. | `src/core/series-store.ts`, `src/core/provenance.ts`, `tests/core/provenance.test.ts` |
| **How do you handle Twelve Data's `day_volume` & missing `sequenceId`?** | We never sum cumulative `day_volume` as per-tick volume (reconciled via historical candles) and never fabricate `sequenceId`s. | `src/feeds/twelve-data-adapter.ts`, `tests/feeds/twelve-data-adapter.test.ts` |
| **How is the Twelve Data API key protected?** | Bound strictly to `server/gateway.mjs` server env; zero `VITE_` secret vars; verified `0` leaks in browser network requests, `dist/`, and `dist-sdk/`. | `server/gateway.mjs`, `scripts/verify-live-twelvedata.mjs` |
| **How do you prevent history/live race conditions & memory leaks?** | `MarketFeedManager` tracks every `AbortController` in `#inFlightRequests`, buffers live ticks during history load with explicit overflow reporting, and `destroy()` tears down timers, observers, listeners, and canvases. | `src/feeds/feed-manager.ts`, `src/api/create-chart.ts`, `tests/api/lifecycle.test.ts` |
| **How do AI agents consume APEX analytics without scraping pixels?** | `chart.getAnalysisContext()`, `getRangeAnalysis()`, `compareRanges()`, and `getCandleProvenance()` return deterministic, versioned JSON (`schemaVersion: "1.0.0"`) computed on raw underlying bars. | `src/core/analytics.ts`, `src/api/create-chart.ts`, `src/app/context-studio.ts` |
