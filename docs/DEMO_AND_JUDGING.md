# APEX Engine — Live Demo Script & Judging Q&A

## 3-Minute Live Demo Flow

1. **Architecture & Zero-Dependency Proof (30s):**
   - Show `package.json` (`0` runtime dependencies, zero charting libraries or UI frameworks) and `tsconfig.core.json` (`"lib": ["ES2022"]`, zero DOM).
   - Point out the production bundle size (`20.62 kB` gzipped JS) and `npm run benchmark` (100,000 bars loaded in ~24–28 ms, 10,000 live ticks ingested in ~9–15 ms).
2. **Smooth Financial Charting UX (45s):**
   - Pan, cursor-anchored wheel zoom, crosshair OHLCV inspection, switch `Candles / Line`, switch `Lin / Log / %`, switch timeframes (`1s`, `1m`, `5m`, `15m`, `1h`), switch instruments (`BTC/USD`, `AAPL`, `EUR/USD`), and hit `End` / `Return to Live`.
3. **Differentiator #1 — Data Integrity Lens + Fault Simulation Lab (50s):**
   - Click **Integrity Lens** (or press `I`). Show the amber missing-interval band on the Canvas and click the detected gap to jump directly to it.
   - Use the **Fault Simulation Lab** to inject real engine faults: **Duplicate Tick** (deduped via explicit `sequenceId`), **Out-of-Order Tick** (quarantined without corrupting candle close), **Historical Correction** (authoritative revision applied), **Disconnect & Backfill** (gap detected, bounded backoff reconnect, reconciled), and **Stale Feed** (watchdog alert).
4. **Differentiator #2 — Intelligent Range Inspector + AI-Agent JSON (55s):**
   - Click **Range Inspector** (or press `R`), `Shift+Drag` across any market swing (or click **Analyze Visible Viewport**).
   - Highlight deterministic metrics: percentage return, max drawdown with exact UTC peak & trough timestamps, unannualized log-return realized volatility, coverage ratio, and data-quality warning pills.
   - Expand **Inspect JSON** and click **Copy AI-Agent JSON** — showing the exact same versioned `schemaVersion: "1.0.0"` payload returned by `chart.getRangeAnalysis()`.

## Anticipated Judge Questions

- **Why build a custom Canvas 2D renderer instead of wrapping Lightweight Charts or ECharts?**
  - Wrapping a library doesn't give ownership of tick reconciliation, gap semantics, or Flutter/Dart portability. Building a two-layer DPR-aware Canvas 2D renderer over a zero-DOM core yields a 20.6 kB gzipped engine with deterministic fault handling and a 1:1 `CustomPainter` migration path.
- **How do you prevent out-of-order ticks from corrupting candles?**
  - Each candle tracks `lastTickTimestampMs` and `SeriesStore` tracks explicit event identity (`symbol + sequenceId`). Older ticks can expand `high`/`low` within the active bar if appropriate, never overwrite a newer `close`, and late ticks for closed bars are quarantined rather than silently mutating history.
- **Why isn't Twelve Data live WebSocket hardcoded yet?**
  - We deliberately refused to guess undocumented protocol frames or hardcode credentials. `MarketFeedManager` is transport-agnostic and ready to bind the official Twelve Data REST/WebSocket adapter once credentials and spec are provided; all synthetic data is visibly labelled `SIMULATED STREAM`.
- **How does `destroy()` prevent memory leaks in SPAs?**
  - Verified by `tests/api/lifecycle.test.ts` (50 repeated create/destroy cycles): `destroy()` disconnects `ResizeObserver`, aborts all listeners via `AbortController`, cancels pending `rAF`, zeros canvas backing stores, clears private `#bars` state, and removes injected DOM wrappers idempotently.
