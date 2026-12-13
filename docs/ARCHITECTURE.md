# APEX Engine — System Architecture

## 1. Architectural Principles

1. **Strict Portable Core (`src/core/`):** Zero DOM types, zero browser APIs (`window`, `document`, `HTMLCanvasElement`, `requestAnimationFrame`, `WebSocket`), and zero runtime dependencies. Enforced at compile time by `tsconfig.core.json` (`"lib": ["ES2022"]`).
2. **Viewport-Only Rendering:** The renderer queries only the visible slice of candles (`[startIndex, endIndex]`) plus 1-bar padding for edge continuity, never iterating over off-screen history.
3. **Ingestion Decoupled from Rendering:** Real-time updates mutate the core store immediately and mark dirty flags; the browser renderer coalesces redraws to at most one Canvas paint per `requestAnimationFrame`.
4. **Encapsulated Data:** Raw series buffers live inside private module/class state owned by the chart instance. Nothing is attached to `window`, `globalThis`, or DOM `data-*` attributes.
5. **Deterministic Cleanup:** Every resource (observers, DOM listeners, rAF handles, canvas backing stores, subscribers) is tracked and released idempotently by `destroy()`.

---

## 2. Conceptual Layers

```text
+-------------------------------------------------------------------+
| 6. Reference Application (src/app/)                               |
|    Vanilla HTML/CSS/TS financial terminal shell & panels          |
+-------------------------------------------------------------------+
                                 |
                                 v
+-------------------------------------------------------------------+
| 5. Public Integration API (src/api/)                              |
|    createChart(), lifecycle, typed events, opaque handle          |
+-------------------------------------------------------------------+
        |                        |                        |
        v                        v                        v
+-------------------+   +--------------------+   +------------------+
| 2. Browser        |   | 3. Interaction     |   | 4. Feed Adapters |
|    Renderer       |   |    Controller      |   |    (src/feeds/)  |
|    (src/renderer/)|   |    (src/interaction)|  |    REST/WS       |
|    Canvas 2D, DPR |   |    Pointer/Touch/  |   |    Normalization |
|    Axes, Overlays |   |    Wheel/Keyboard  |   |    & Reconnect   |
+-------------------+   +--------------------+   +------------------+
        |                        |                        |
        +------------------------+------------------------+
                                 v
+-------------------------------------------------------------------+
| 1. Portable Core (src/core/)  [ZERO DOM / ZERO RUNTIME DEPS]      |
|    Contracts | Series Store | Aggregation | Scales | Viewport     |
|    Data Integrity Tracker | Range Analytics Engine                |
+-------------------------------------------------------------------+
                                 ^
                                 |
+-------------------------------------------------------------------+
| 7. Testing & Benchmarking (tests/)                                |
|    Vitest unit/edge-case tests, leak checks, perf benchmarks      |
+-------------------------------------------------------------------+
```

---

## 3. Folder Structure

```text
apex-engine/
├── index.html                  # Reference app shell
├── package.json                # Zero runtime dependencies
├── tsconfig.json               # Full workspace strict TypeScript config
├── tsconfig.core.json          # Core-only strict check (ES2022 lib, NO DOM)
├── vite.config.ts              # Minimal Vite dev & production build
├── .env.example                # Placeholder env vars only
├── .gitignore
├── README.md
├── docs/
│   ├── RESEARCH.md
│   ├── ARCHITECTURE.md
│   ├── DECISIONS.md
│   ├── PRODUCT.md
│   ├── DESIGN.md
│   └── TEST_PLAN.md
├── src/
│   ├── core/                   # Portable core (pure TypeScript)
│   │   ├── contracts/          # Pure data contracts (time, market, viewport, options, quality, analytics)
│   │   ├── validation.ts       # Pure input guards & invariants
│   │   └── index.ts
│   ├── renderer/               # Browser Canvas 2D renderer (Batch 2)
│   ├── interaction/            # Pointer, touch, wheel, keyboard controller (Batch 2-3)
│   ├── feeds/                  # Feed adapter contracts & Twelve Data adapter (Batch 3)
│   ├── api/                    # Framework-agnostic public API & types
│   └── app/                    # Reference financial terminal (vanilla TS/CSS)
└── tests/
    └── core/                   # Portable core unit & contract tests
```

---

## 4. Explicit Ownership of State, Data, and Resources

| Domain | Owner | Lifecycle & Invariants |
| --- | --- | --- |
| Canonical OHLCV bars & tick aggregation | `src/core/` (`SeriesStore`) | Private instance state; strictly ascending `timestampMs`; cleared on `destroy()`. Never exposed by mutable reference. |
| Viewport (`visibleRange`, bar spacing, price scale mode) | `src/core/` (`ViewportState`) | Pure numeric state; updated by API calls or normalized interaction deltas. |
| Data quality events, gap intervals, stream stats | `src/core/` (`IntegrityTracker`) | Append-only bounded ring buffer of `DataQualityEvent`s; recomputed on history load, update, or connection state change. |
| Range selection & deterministic analytics | `src/core/` (`RangeAnalyzer`) | Pure function of `(candles, qualityEvents, timeRange)` returning frozen `RangeAnalysisResult`. |
| Canvas 2D contexts, backing store, DPR sizing | `src/renderer/` | Owned by renderer; created on `createChart()`, resized via `ResizeObserver` / `resize()`, zeroed and detached on `destroy()`. |
| Pointer/touch/wheel/keyboard listeners & rAF ID | `src/interaction/` & `src/api/` | Registered with `AbortController` where supported and explicit teardown list; 100% removed on `destroy()`. |
| WebSocket/HTTP connections & reconnect timers | `src/feeds/` | External to core; injected or wired by caller/app; closed cleanly on `destroy()` or adapter `disconnect()`. |

---

## 5. Flutter / Dart Portability Strategy

Because `src/core/` compiles with `"lib": ["ES2022"]` and zero browser imports, porting APEX to Flutter/Dart follows a direct 1:1 module mapping:

| TypeScript (`src/core/`) | Dart / Flutter Equivalent | Notes |
| --- | --- | --- |
| `contracts/*.ts` (immutable interfaces & unions) | `sealed class` / immutable `@immutable` data classes | Exact field & unit parity (`EpochMs` as `int`, prices as `double`) |
| `SeriesStore` (sorted arrays / `Float64List`) | `Float64List` / `Int64List` from `dart:typed_data` | Same binary-search viewport slicing |
| `TimeScale` / `PriceScale` math | Pure Dart classes | Identical `timeToX`, `xToTime`, `priceToY`, `yToPrice` formulas |
| `IntegrityTracker` & `RangeAnalyzer` | Pure Dart classes | Identical JSON output (`schemaVersion: "1.0.0"`) |
| `src/renderer/` (Canvas 2D) | Flutter `CustomPainter` (`dart:ui.Canvas`) | Both are immediate-mode 2D canvases (`moveTo`, `lineTo`, `drawRect`) |
| `src/interaction/` (Pointer/Touch) | Flutter `GestureDetector` / `Listener` | Emits the same normalized pan/zoom/crosshair intents into core |

No browser assumptions (CSS pixels vs DPR, DOM events, `Date` formatting quirks) leak into `src/core/`, so Flutter reuses the exact architecture and test vectors.

---

## 6. Refined Public API Design

Defined in `src/api/types.ts`:

```ts
export function createChart(
  container: HTMLElement,
  options?: Partial<ChartOptions>,
): ApexChartHandle;
```

### Methods on `ApexChartHandle`

| Method | Signature | Refinement & Rationale |
| --- | --- | --- |
| `setSeries` | `setSeries(descriptor: SeriesDescriptor): void` | Declares active instrument metadata (symbol, precision, optional session schedule) independently of bar data. |
| `setHistory` | `setHistory(candles: readonly Candle[], options?: HistoryLoadOptions): HistoryLoadReceipt` | Supports `mode: 'replace' \| 'prepend'` and `preserveVisibleRange` to avoid viewport jumps when loading older history. |
| `pushUpdate` | `pushUpdate(event: MarketUpdateEvent): UpdateReceipt` | Accepts ticks, live bar updates, or historical corrections; returns structured `UpdateReceipt` instead of throwing or silently dropping. |
| `setTimeframe` | `setTimeframe(timeframe: Timeframe): void` | Switches active bar interval cleanly while anchoring the visible window. |
| `setVisibleRange` | `setVisibleRange(range: TimeRange): void` | Sets visible time bounds; clamped to valid domain without NaN/Infinity. |
| `getVisibleRange` | `getVisibleRange(): VisibleRange \| null` | Returns both time bounds (`fromMs`, `toMs`) and logical bar index bounds (`fromIndex`, `toIndex`), or `null` when empty. |
| `resize` | `resize(width?: number, height?: number): void` | Supports explicit sizing or container auto-measurement with DPR scaling. |
| `subscribe` | `subscribe<K extends ChartEventType>(event: K, listener: ChartEventListener<K>): Unsubscribe` | Typed subscription returning an `Unsubscribe` callback to prevent listener leaks. |
| `getRangeAnalysis` | `getRangeAnalysis(range: TimeRange): RangeAnalysisResult` | Deterministic, versioned JSON (`1.0.0`) analytics for both UI Range Inspector and AI agents. |
| `getDataQuality` | `getDataQuality(range?: TimeRange): DataQualityReport` | Returns structured Data Integrity Lens report for the full series or a specific time range. |
| `setConnectionState` | `setConnectionState(state: FeedConnectionState): void` | **Added refinement:** Lets feed adapters inform the Data Integrity Lens of `connected \| reconnecting \| stale \| disconnected` without coupling core to WebSockets. |
| `destroy` | `destroy(): void` | Idempotent full teardown of observers, listeners, rAF, canvas buffers, and private series storage. |
