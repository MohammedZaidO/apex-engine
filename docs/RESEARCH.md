# APEX Engine — Competitive & Design Research

> **Status:** Batch 1 Research
> **Epistemic standard:** Every claim below is tagged as **[Verified]** (directly confirmed in official documentation, repository code, or maintainer statements) or **[Hypothesis]** (engineering inference to be validated in later batches).

---

## 1. Competitive Landscape Analysis

### 1.1 TradingView & Lightweight Charts

- **Official sources:**
  - Getting Started & API: https://tradingview.github.io/lightweight-charts/docs
  - Realtime Updates Example: https://tradingview.github.io/lightweight-charts/examples/data/realtime-updates
  - Repository & Official Usage Guide: https://github.com/tradingview/lightweight-charts/blob/master/.github/skills/lightweight-charts/SKILL.md
  - Issue #504 (Updating past/whitespace bars): https://github.com/tradingview/lightweight-charts/issues/504
  - PR #2194 (Historical update edge case): https://github.com/tradingview/lightweight-charts/pull/2194
  - TradingView Date & Price Range Tool: https://www.tradingview.com/support/solutions/43000516996-date-and-price-range-drawing-tools/
- **What it does particularly well:**
  - **[Verified]** Purpose-built HTML5 Canvas 2D financial chart with small footprint, smooth pan/zoom, crisp HiDPI rendering, and a clean factory API (`createChart`, `addSeries`, `setData`, `update`).
  - **[Verified]** Logical-index time scale removes market-closure gaps naturally by spacing bars ordinally while mapping back to timestamps.
- **Real-time data & rendering approach:**
  - **[Verified]** `setData()` loads full history; `update(bar)` appends when `time > last` or replaces when `time === last`. Targets ES2020 and is strictly client-side (no Node.js/headless core).
- **User & developer friction:**
  - **[Verified]** Series data must be strictly ascending with unique timestamps; out-of-order updates throw or are rejected (`Cannot update oldest data`), and duplicates replace silently.
  - **[Verified]** Prepending older history has no dedicated `prepend()` method — developers must rebuild the full array, call `setData()`, and manually save/restore the visible logical range to prevent the viewport from snapping.
  - **[Verified]** Missing intervals are represented only as manual "whitespace" objects (`{ time }` with no values); there is no built-in distinction between expected market closures, confirmed missing intervals, and unknown coverage.
  - **[Verified]** Tightly coupled to browser DOM/Canvas; cannot be ported cleanly to Dart/Flutter without rewriting the model and scale math.
- **Concepts to adopt independently:**
  - Separation of logical bar index from calendar timestamp for gap-free navigation, paired with DPR-aware multi-layer Canvas 2D rendering.
- **Unnecessary for our scope:**
  - Multi-pane drawing tool ecosystems, Pine Script integration, and 50+ built-in technical indicator overlays.

### 1.2 Highcharts Stock

- **Official sources:**
  - Boost Module (WebGL): https://www.highcharts.com/docs/advanced-chart-features/boost-module
  - Data Grouping: https://www.highcharts.com/docs/stock/data-grouping
  - Ordinal X-Axis API: https://api.highcharts.com/highstock/xAxis.ordinal
- **What it does particularly well:**
  - **[Verified]** Automatic `dataGrouping` aggregates dense series into pixel-width buckets (`groupPixelWidth`) so zoomed-out views remain readable and fast.
  - **[Verified]** Configurable `xAxis.ordinal` lets users toggle between ordinal (gap-collapsed) and true-time (`ordinal: false` with `gapSize`) axes.
- **Real-time data & rendering approach:**
  - **[Verified]** Default SVG renderer inside the DOM, with an optional WebGL `Boost` module that activates above point/series thresholds.
- **User & developer friction:**
  - **[Verified]** Commercial license required for commercial use; SVG DOM nodes degrade at high point counts, while `Boost` disables or alters standard features (including ordinal axis behavior when above `boostThreshold`).
  - **[Hypothesis]** Heavy bundle and configuration surface make it awkward to embed as a lean, portable engine.
- **Concepts to adopt independently:**
  - Explicit pixel-budget aggregation/culling and user-visible gap handling rather than silently hiding missing intervals.
- **Unnecessary for our scope:**
  - SVG export pipelines, 3D charts, Gantt/treemap/map chart types, and legacy browser shims.

### 1.3 amCharts 5 Stock Chart

- **Official sources:**
  - Stock Chart Docs: https://docs.amcharts.com/v5/charts/stock/
  - Migration from v4 (Canvas Architecture): https://docs.amcharts.com/v5/migrating-from-amcharts-4/
  - Live Stock Data Demo: https://www.amcharts.com/demos/live-stock-data/
- **What it does particularly well:**
  - **[Verified]** Re-architected from SVG (v4) to Canvas 2D (v5) with `turboMode` for candlesticks, synced multi-panel layout, and explicit `Root` lifecycle management.
- **Real-time data & rendering approach:**
  - **[Verified]** Updates the latest candle in place on each tick (updating `close`, stretching `high`/`low`), opening a new candle at the next interval boundary. Recommends dropping old candles in long-running sessions to bound memory.
- **User & developer friction:**
  - **[Verified]** Requires three modules (`index`, `xy`, `stock`) and a verbose `Root` object-tree pattern; commercial license required for watermark-free use.
  - **[Verified]** `turboMode` trades away per-candle interactivity/events to draw directly to Canvas.
- **Concepts to adopt independently:**
  - Direct Canvas 2D batch drawing for candles, explicit root lifecycle disposal (`destroy()`), and bounded-memory streaming awareness.
- **Unnecessary for our scope:**
  - Built-in drawing toolbars, comparison overlays, and general-purpose scene-graph framework.

### 1.4 Apache ECharts

- **Official sources:**
  - Candlestick Series Option Reference: https://echarts.apache.org/en/option.html
  - DataZoom Component Docs: https://apache.googlesource.com/echarts-doc/+show/93f3b794cc399cd2e5edd82e3243495b8a21a558/en/option/component/data-zoom.md
  - Scheduler Pipeline Source: https://raw.githubusercontent.com/apache/echarts/master/src/core/Scheduler.ts
- **What it does particularly well:**
  - **[Verified]** Broad open-source visualization suite with Canvas rendering, `large` mode (`largeThreshold: 600`), and `progressive` chunked rendering (`progressive: 3000`) to avoid blocking the main thread on very large datasets.
  - **[Verified]** Flexible `dataZoom` (inside pointer/touch zoom, slider, and marquee select).
- **Real-time data & rendering approach:**
  - **[Verified]** Option-diffing (`setOption`) and task-scheduler pipeline; `large` mode optimizes rendering by disabling per-item custom styling.
- **User & developer friction:**
  - **[Verified]** Declarative mega-option object model is heavy for high-frequency tick-by-tick financial streaming; in uPlot's published benchmark for 3,600 streaming points at 60fps, ECharts consumed ~70% CPU and ~85MB RAM vs uPlot's ~10% CPU and ~12.3MB RAM (source: https://github.com/leeoniya/uPlot/).
  - **[Hypothesis]** Financial semantics (OHLCV candle aggregation, tick-to-bar reconciliation, market-closure vs missing-interval classification) are second-class compared to general BI charts.
- **Concepts to adopt independently:**
  - Frame-budget awareness (never block the 16.6ms UI frame) and multi-modal zoom (pointer wheel, touch pinch, keyboard).
- **Unnecessary for our scope:**
  - Declarative JSON chart grammar for 20+ non-financial chart types, ZRender scene graph.

### 1.5 uPlot

- **Official sources:**
  - Repository & Benchmarks: https://github.com/leeoniya/uPlot/
  - PR #1025 (Linear Pathbuilder & M4 Decimation): https://github.com/leeoniya/uPlot/pull/1025
  - Issue #1119 (Min-Max / M4 Pixel Mapping): https://github.com/leeoniya/uPlot/issues/1119
- **What it does particularly well:**
  - **[Verified]** Extreme Canvas 2D speed and low memory (~50 KB, ~166k points cold render in ~25ms, ~10% CPU / 12.3MB RAM streaming 3,600 points at 60fps).
  - **[Verified]** Columnar array layout and M4/min-max per-pixel decimation (`first`, `min`, `max`, `last` per horizontal pixel) guarantee that price spikes are never visually lost when zoomed out.
- **Real-time data & rendering approach:**
  - **[Verified]** Pure Canvas 2D, zero DOM nodes per data point, immediate-mode path construction with `requestAnimationFrame` pacing.
- **User & developer friction:**
  - **[Verified]** General time-series plotter rather than a financial OHLCV engine — candlesticks, real-time tick-to-candle reconciliation, and financial range analytics require custom plugins.
  - **[Verified]** Explicit caveat from author: Canvas 2D begins to struggle past ~100k *in-view* points without decimation.
- **Concepts to adopt independently:**
  - Viewport-only slicing + spike-preserving min-max/OHLC aggregation when bars-per-pixel exceeds 1; typed/columnar-friendly internal storage; `rAF`-coalesced rendering.
- **Unnecessary for our scope:**
  - Generic multi-axis telemetry plugin hooks.

### 1.6 D3.js

- **Official sources:**
  - Getting Started: https://d3js.org/getting-started
  - d3-scale: https://d3js.org/d3-scale
  - d3-shape (SVG & Canvas): https://d3js.org/d3-shape
  - Scott Logic (SVG vs Canvas vs WebGL): https://blog.scottlogic.com/2020/05/01/rendering-one-million-points-with-d3.html
  - D3FC Issue #1203 (Realtime HF Data): https://github.com/d3fc/d3fc/issues/1203
- **What it does particularly well:**
  - **[Verified]** Composable, mathematically clean primitives (`d3-scale`, `d3-shape`) where domain-to-range mapping is completely decoupled from rendering.
- **Real-time data & rendering approach:**
  - **[Verified]** Primarily SVG data-joins (practical ceiling ~1,000 live DOM elements before layout thrash); Canvas rendering is possible via `.context(ctx)` but requires manual dirty-layer bookkeeping and viewport culling.
- **User & developer friction:**
  - **[Verified]** Not a charting library out of the box — pan/zoom/crosshair/touch/streaming/candle layout must all be engineered manually.
- **Concepts to adopt independently:**
  - Pure, stateless mathematical scales (`domain -> range` and `range -> domain`) that live in our portable core and translate 1:1 to Dart/Flutter.
- **Unnecessary for our scope:**
  - SVG DOM data-join engine, transition interpolators, geographic projections.

---

## 2. Honest Evaluation of Proposed Differentiators

### Differentiator 1: Data Integrity Lens

- **What competitors already do [Verified]:**
  - Lightweight Charts supports manual whitespace points (`{ time }`), but does not classify *why* data is missing or surface stream anomalies (duplicates, out-of-order packets, historical corrections, stale feeds) on the chart.
  - Highcharts Stock has `gapSize` on non-ordinal axes, which visually breaks a line when a gap exceeds a threshold, without distinguishing market closures from feed dropouts.
- **Real user/developer friction [Verified]:**
  - Developers integrating WebSocket market feeds repeatedly hit silent data corruption: out-of-order ticks dropped or throwing errors (Lightweight Charts #504), duplicate ticks distorting volume, reconnect gaps hidden by ordinal axes, and stale feeds looking identical to quiet markets.
- **Verdict — Keep & Refine:**
  - Genuinely differentiated and directly aligned with the hackathon's reconnect/duplicate/out-of-order/missing-interval criteria.
  - **Refinement:** Never guess market calendars blindly. Classify intervals into three honest states: `expected_closure` (only when a session schedule hint is provided), `confirmed_missing` (gap inside an active session or across a known reconnect window), and `unknown_coverage` (gap with no calendar metadata).

### Differentiator 2: Intelligent Range Inspector (Human + AI-Agent JSON)

- **What competitors already do [Verified]:**
  - TradingView has "Date and Price Range" drawing tools (https://www.tradingview.com/support/solutions/43000516996-date-and-price-range-drawing-tools/) that show absolute price move, percentage change, pips, bar count, elapsed time, and optional volume in a visual label.
- **Real gap [Verified & Hypothesis]:**
  - **[Verified]** Existing range tools are visual drawing annotations — they do not compute risk/quality metrics (maximum drawdown, realized volatility, data coverage ratio) and do not expose a deterministic, versioned JSON contract with methodology, units, and quality warnings for developers or AI agents.
  - **[Hypothesis]** Giving traders instant analytical evidence (return, max drawdown, realized volatility, price range, observation count, coverage %) *and* exposing the exact same calculation via `getRangeAnalysis()` as a versioned JSON schema (`1.0.0`) makes APEX uniquely useful for both human analysts and LLM/agent workflows without making unsupported predictions.
- **Verdict — Keep & Refine:**
  - Clearly acknowledge TradingView's Date & Price Range tool as prior art, and differentiate on: (1) risk + reliability metrics (max drawdown, realized volatility, coverage %), (2) zero-prediction deterministic methodology metadata, and (3) a first-class versioned JSON API (`getRangeAnalysis()`).

---

## 3. Design Reference Research (Mobbin)

Reviewed financial and dark-mode analytical web interfaces via Mobbin MCP:

- **[Uniswap — Token Price Chart (Web)](https://mobbin.com/screens/7bae635e-b696-4b2b-8899-e9ae638202ca?utm_source=other&utm_medium=ai-assistant&utm_source_platform=mcp):** Deep charcoal/graphite canvas, right-aligned price axis with subtle dotted gridlines, compact bottom timeframe selector (`1H 1D 1W 1M 1Y All`), large tabular price readout, and a single contextual right-hand panel — keeping the chart dominant.
- **[Tines — Dark Monitoring View (Web)](https://mobbin.com/screens/155425a1-3a8c-45e0-b1e8-41b526c9a665?utm_source=other&utm_medium=ai-assistant&utm_source_platform=mcp):** High-contrast graphite-black surfaces with restrained emerald/teal signal lines, compact inline KPI strip above the plot, and a clean tabular right-side inspection list without decorative card clutter.

These directly inform `docs/DESIGN.md`.
