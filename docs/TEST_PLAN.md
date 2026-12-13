# APEX Engine — Test & Verification Plan

## 1. Testing Strategy

We use **Vitest** as a lightweight dev-only test runner, keeping zero runtime dependencies in the portable core. Tests are organized by layer so `src/core/` runs fast in pure Node.js without any browser or DOM mocks.

---

## 2. Test Matrix by Batch

### Batch 1 (Foundation — Active Now)
- **Contract validation (`tests/core/contracts.test.ts`):**
  - Valid & invalid `EpochMs` timestamps (negative, NaN, float, Infinity).
  - Valid & invalid OHLCV `Candle` invariants (`high >= max(open, close)`, `low <= min(open, close)`, non-negative finite volume).
  - `TimeRange` validation (`fromMs <= toMs`, finite integers).
  - `Timeframe` interval duration mapping (`1s` through `1d`).
  - Data quality event and versioned `RangeAnalysisResult` (`schemaVersion: "1.0.0"`) structural checks.
- **Portability compile check:** `npm run typecheck:core` (`tsc -p tsconfig.core.json --noEmit` with `"lib": ["ES2022"]` only).
- **Full typecheck & production build:** `npm run typecheck` and `npm run build`.

### Batch 2 (Core Engine + Canvas 2D Renderer)
- **SeriesStore & Aggregation:**
  - Strict ascending ordering, `setHistory` replace vs prepend with preserved visible range.
  - Duplicate detection, same-bar live tick merging, out-of-order quarantine, and surgical historical corrections.
  - Tick-to-candle aggregation across timeframe boundaries.
- **Scale Mathematics:**
  - Round-trip accuracy of `timeToX` / `xToTime` and `priceToY` / `yToPrice`.
  - Viewport-only slicing (`[startIdx, endIdx]`) returns exact visible bars + 1-bar edge padding.
  - Extreme zoom-in (1 bar) and zoom-out (50,000 bars) produce zero `NaN` / `Infinity` coordinates.

### Batch 3 (Real-Time Feed, Interaction, & Differentiators)
- **Data Integrity Lens:**
  - Gap classification tests for `expected_closure`, `confirmed_missing`, and `unknown_coverage`.
  - Reconnect replay with duplicate + out-of-order + gap backfill bursts.
- **Intelligent Range Inspector:**
  - Deterministic verification of return %, max drawdown (peak/trough timestamps), realized volatility (log returns), coverage ratio, and quality warnings on synthetic fixtures with known exact answers.
  - JSON serialization & schema version validation.

### Batch 4 (Lifecycle, Security, & Benchmarks)
- **Lifecycle & Leak Checks:**
  - Create/destroy 100 chart instances in sequence; assert zero lingering listeners, zero active rAF loops, zero `window` globals, and zero raw series data in DOM nodes.
- **Performance Benchmarks (Real Measured Numbers Only):**
  - Cold render time for 1k / 10k / 50k candles (viewport-sliced).
  - 1Hz and 60Hz live update frame-time distribution (p50 / p95 / p99 ms) measured on real hardware — never fabricated.
