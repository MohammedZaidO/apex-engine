# APEX Engine — One-Page Technical Summary for Judges

**Production Demo (Simulated + Replay + API Lab):** https://apex-engine-ie3a.vercel.app/  
**Repository:** https://github.com/MohammedZaidO/apex-engine · **Release:** `v1.0.0-rc2` (`0` runtime dependencies)

---

## 1. Problem
Real-time financial charts in web apps often couple rendering to a UI framework, silently corrupt bars when live ticks arrive out-of-order or race with historical backfills, and force developers or AI agents to scrape pixels instead of querying structured market truth.

## 2. Solution & Architecture
**APEX Engine** is a custom, framework-agnostic financial charting SDK and reference terminal built from scratch with **zero third-party charting libraries** and **zero runtime dependencies**:
- **Portable Pure Core (`src/core/`):** Compiled with `tsconfig.core.json` (`ES2022` only, **zero DOM**) — sorted `SeriesStore`, `TimeScale`/`PriceScale`, `ViewportManager`, `IntegrityTracker`, bounded `CandleProvenanceTracker`, and raw-bar `analyzeRange()` / `compareRanges()` / `buildBase100Curve()`. Ready for 1:1 Flutter/Dart porting (`docs/FLUTTER_PORTABILITY.md`, `tests/fixtures/portable-core-fixtures.json`).
- **Two-Layer Canvas 2D Renderer (`src/renderer/`):** Base canvas for candles/grid/gaps + overlay canvas for crosshair/range selection, `rAF`-coalesced, with OHLC-preserving adaptive decimation (`decimateCandlesOhlc()`).
- **Resilient Feed & Secure Twelve Data Gateway (`src/feeds/` + `server/gateway.mjs`):** `MarketFeedManager` buffers live ticks during history load, cancels stale requests on symbol/timeframe switches, reconnects with exponential backoff + backfill, and keeps `TWELVE_DATA_API_KEY` strictly server-side with shared WebSocket multiplexing and 20s REST caching.
- **Standalone Public SDK (`src/api/`):** `createChart(container, options)` packaged as ESM (`23.61 kB` gz) and UMD (`20.02 kB` gz) with full `.d.ts` declarations and clean `destroy()` teardown.

## 3. Three Strongest Differentiators
1. **Data Integrity Lens + Market Event Microscope (`getCandleProvenance()`):** Click any candle to inspect whether it is a historical snapshot or live-derived, finalized vs incomplete, duplicate/delayed-close-protected/correction counts, and bounded event timeline — never fabricating intrabar ticks from OHLC snapshots.
2. **Comparative Visual Intelligence (`compareRanges()` + `getBase100RangeSeries()`):** Native SVG Base-100 curves computed strictly on raw underlying bars, keeping normalized progress distinct from raw UTC timestamps and breaking lines across missing intervals rather than interpolating.
3. **Agent Context Studio (`getAnalysisContext()`):** Deterministic, versioned (`schemaVersion: "1.0.0"`) JSON export for AI agents and scripts — zero LLM calls, zero raw licensed tick dumps.

## 4. Verified Live Twelve Data Streaming & Performance Measurements
- **Sustained Live Twelve Data Session (`BTC/USD · Binance`, Chrome `2×` DPR):** `615.8 s` (`10.26 min`) continuous stream · **`597` genuine events** (`0.969/s`) · `36,566` `rAF` frames (**`p50: 16.7 ms` / `p99: 16.8 ms`**) · Canvas paint **`p50: 0.50 ms` / `p99: 3.20 ms`** · **`1` API credit** consumed · controlled upstream WS drop (`SIGUSR2`) recovered `CONNECTED → RECONNECTING → CONNECTED` with backfill · `0` secret leaks · `0` errors.
- **Core Scale Benchmarks (`npm run benchmark`, Node 22):** `100,000` bars load **`19.18 ms`** · `10,000` live ticks **`6.05 ms`**.
- **Automated Verification:** **`70/70` tests PASS** across `17` suites (including real RFC 6455 WebSocket transport, hand-calculated analytical audit, 50× lifecycle churn, and external UMD/ESM/TS consumer verification).

## 5. Minimal SDK Integration Example
```ts
import { createChart } from 'apex-engine';

const chart = createChart(document.getElementById('chart')!, {
  series: { id: 'btc', symbol: 'BTC/USD', currency: 'USD', calendar: { continuous24x7: true } },
  timeframe: '1m',
});
chart.setHistory(candles, { mode: 'replace', timeframe: '1m' });
chart.pushUpdate({ kind: 'tick', symbol: 'BTC/USD', timestampMs: Date.now(), price: 94210.5 });
const context = chart.getAnalysisContext();
// Clean full teardown:
chart.destroy();
```

## 6. Known Limitations & Backup Demo Plan
- Twelve Data live `price` events do not provide per-trade `sequenceId` or incremental tick volume (`day_volume` is cumulative daily volume and is never summed as tick volume).
- Public Vercel intentionally runs in explicitly labelled `SIMULATED STREAM` and `SIMULATED REPLAY` modes (no external market-data redistribution without organizer permission).
- **Backup Demo (Zero Setup):** Open https://apex-engine-ie3a.vercel.app/, click **Judge Guide** in the top strip (or press `?`), and step through all 7 interactive capabilities (`Chart View → Provenance → Integrity → Compare A/B → Agent JSON → Replay Lab → API Lab`).
- **Local Live Demo:** `TWELVE_DATA_API_KEY="<key>" npm run gateway` + `npm run dev` → `http://localhost:5173/?mode=live`.
