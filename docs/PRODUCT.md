# APEX Engine — Product Specification

**Tagline:** *Market intelligence. Engineered from the ground up.*

## 1. Product Positioning

APEX Engine is a framework-agnostic, zero-dependency financial charting core paired with a lean reference terminal built for three audiences:
1. **Traders & Analysts:** Fast, flicker-free price inspection with honest visibility into whether the data on screen is complete and fresh.
2. **Developers:** A clean, typed, leak-free charting API (`createChart()`) that embeds in any web stack today and maps cleanly to Flutter/Dart tomorrow.
3. **AI Agents:** Deterministic, versioned JSON analytics (`getRangeAnalysis()`, `getDataQuality()`) with explicit methodology, units, timestamps, and data-quality warnings.

---

## 2. Signature Differentiator 1: Data Integrity Lens

### Problem
Real-time market streams suffer from WebSocket disconnects, dropped bars, duplicate packets, out-of-order arrivals, and historical revisions. Most charting libraries either hide gaps via ordinal axes or throw exceptions on out-of-order updates — leaving users to trust incomplete charts blindly.

### Solution
A toggleable, chart-native reliability layer powered by `src/core/`'s `IntegrityTracker`:
- **Honest Gap Classification:** Marks time discontinuities directly on the time axis and optional subtle vertical bands using three distinct states:
  - `expected_closure` (muted neutral — e.g., scheduled weekend/overnight closure when calendar metadata is provided)
  - `confirmed_missing` (amber — missing bars during an active session or recorded reconnect outage)
  - `unknown_coverage` (subtle dashed neutral — gap detected with no calendar metadata)
- **Live Stream Health Indicator:** Surfaces `connected`, `reconnecting`, `stale` (no updates beyond threshold while market is active), and `disconnected` states cleanly in the compact terminal header.
- **Inspectable Anomalies:** Clicking or hovering a flagged interval reveals exact timestamps, missing bar count, duplicate/out-of-order counts, historical corrections, and recovery status.

---

## 3. Signature Differentiator 2: Intelligent Range Inspector

### Problem
Existing measurement tools (such as TradingView's Date & Price Range tool) draw visual annotations showing price delta, percentage move, and bar count, but lack risk/reliability metrics and cannot be queried programmatically as structured analytical evidence by developers or AI agents.

### Solution
A chart-native range selection mode (Shift+drag or toolbar toggle, plus keyboard range adjustment) that computes deterministic metrics over `[fromMs, toMs]` and exposes the exact same payload via `chart.getRangeAnalysis({ fromMs, toMs })`:

- **Core Metrics:**
  - `returnAbsolute` & `returnPct` (close-to-close or open-to-close, explicitly stated in `methodology`)
  - `highPrice`, `lowPrice`, `priceRangeAbsolute`, `priceRangePct`
  - `maxDrawdownPct` (peak-to-trough percentage drop within the selected window, with `peakTimestampMs` and `troughTimestampMs`)
  - `realizedVolatilityPct` (sample standard deviation of log returns across consecutive observed bars, non-annualized per-bar and clearly documented — never extrapolated when sample size < 2)
  - `observationCount`, `expectedObservationCount`, `coverageRatio` (0–1)
  - `totalVolume` (nullable if series has no volume)
- **AI-Agent JSON Contract (`schemaVersion: "1.0.0"`):**
  - Includes `symbol`, `timeframe`, `requestedRange`, `effectiveRange`, `units`, `methodology`, `metrics`, and `qualityWarnings` (e.g., `["CONFIRMED_MISSING_INTERVALS", "LOW_SAMPLE_SIZE"]`).
  - **Strict guardrail:** Zero price forecasts, zero buy/sell signals, zero unsupported trading advice.

---

## 4. Scope Boundaries (Hackathon Discipline)

- **In scope:** Candlestick & line rendering, smooth pan/zoom/crosshair/hover/touch, timeframe switching, resilient historical + WebSocket ingestion, Data Integrity Lens, Intelligent Range Inspector (UI + JSON API), full `destroy()` cleanup, automated tests & benchmarks.
- **Explicitly out of scope:** Order execution/brokerage, social feeds, 50+ lagging technical indicators, user accounts/auth, server-side database persistence, AI price predictions.
