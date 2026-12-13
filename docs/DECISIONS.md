# APEX Engine — Engineering Decisions (ADRs)

## ADR-001: Pure TypeScript + Native Canvas 2D, Zero Runtime Core Dependencies

- **Decision:** Build the entire charting engine in strict TypeScript using native Canvas 2D for browser rendering and zero runtime dependencies in `src/core/`.
- **Why:** Meets hackathon constraints, keeps bundle size minimal, avoids SVG DOM bottlenecks (which degrade past ~1,000 live elements), and avoids WebGL context limits/startup overhead for typical financial viewports (< 50k visible bars).
- **Trade-off:** We implement scales, hit-testing, and text layout ourselves instead of inheriting a scene graph. This is acceptable because financial chart geometry is regular (rectangles, wicks, gridlines, crosshair) and benefits from direct batch drawing.

## ADR-002: Compiler-Enforced Core Portability (`tsconfig.core.json`)

- **Decision:** Maintain a dedicated `tsconfig.core.json` with `"lib": ["ES2022"]` (no `"DOM"`) targeting `src/core/`.
- **Why:** Verbal discipline fails under hackathon time pressure. Having `tsc -p tsconfig.core.json --noEmit` fail the build if anyone references `window`, `document`, or `CanvasRenderingContext2D` in `src/core/` guarantees Flutter/Dart portability.
- **Trade-off:** Two tiny tsconfig files to keep in sync; negligible overhead.

## ADR-003: Canonical Timestamp Semantics

- **Decision:** All timestamps in `src/core/` are **UTC Unix epoch milliseconds** (`EpochMs`, integer `number`), representing the **inclusive start (open time)** of each OHLCV bar (`[openTimeMs, openTimeMs + intervalMs)`).
- **Why:**
  - Milliseconds natively support sub-second ticks and 1-second WebSocket updates without floating-point seconds drift.
  - Bar-open alignment is unambiguous across timeframes (`1s`, `1m`, `5m`, `1h`, `1d`) and matches standard exchange/aggregation conventions.
  - UTC avoids local timezone/DST corruption in storage and analytics; local timezone formatting is strictly a presentation concern in the renderer.
- **Validation invariant:** Reject non-finite, negative, or non-integer timestamps (`!Number.isSafeInteger(ts) || ts < 0`).

## ADR-004: Duplicate, Out-of-Order, and Historical Correction Policy

- **Decision:** Never throw unhandled exceptions on messy real-time feeds, and never silently corrupt data. Every `pushUpdate()` call is classified and returns an explicit `UpdateReceipt` while logging a `DataQualityEvent` when anomalous:
  1. **Exact duplicate** (same timestamp & identical payload or duplicate sequence/trade key): **Ignore** mutation, increment `duplicateCount`, emit `duplicate_update` quality event, return `{ status: 'duplicate' }`.
  2. **Same-bar live update** (timestamp equals current open bar, newer price/volume): **Merge** into the active candle (`high = max`, `low = min`, `close = price`, `volume += delta` for ticks or replace for candle snapshots), return `{ status: 'accepted' }`.
  3. **Out-of-order late update** (timestamp strictly older than the latest bar):
     - If marked `kind: 'correction'` (or explicit revision): **Apply** surgical historical update at the binary-searched index, emit `historical_correction` quality event with before/after summary, return `{ status: 'corrected' }`.
     - If unflagged late tick/bar: **Do not blindly overwrite closed history**; record `out_of_order_update` quality event (with policy configurable: default `quarantine` or optional `upsert_if_missing` for reconnect backfill), return `{ status: 'out_of_order' }`.
  4. **Invalid OHLCV** (`high < max(open, close)`, `low > min(open, close)`, `NaN`, negative volume): **Reject** safely, emit `invalid_payload` quality event, return `{ status: 'rejected' }`.
- **Why:** Directly resolves real-world WebSocket failure modes and Lightweight Charts' throw-on-old-data friction while preserving auditability for the Data Integrity Lens.

## ADR-005: Honest Missing-Interval Classification

- **Decision:** Distinguish three gap classes whenever `nextBar.timestampMs - prevBar.timestampMs > intervalMs`:
  - `expected_closure`: Gap falls entirely within a known non-trading session window declared on `SeriesDescriptor.calendar`.
  - `confirmed_missing`: Gap occurs inside a declared active trading session OR spans a recorded feed disconnect/reconnect window.
  - `unknown_coverage`: Gap exceeds `intervalMs`, but no session calendar was provided and no disconnect was observed.
- **Why:** Many markets (equities, FX, crypto) have very different trading hours, and holidays vary by exchange. Labeling an unverified weekend gap as "confirmed missing" would create false alarms; labeling a mid-session WebSocket outage as "normal" would hide data loss. Three-state classification is technically honest.

## ADR-006: Private Series Encapsulation

- **Decision:** Store series arrays inside private class fields (`#candles`) in the core store, never exposed on `window`, global registries, or DOM attributes. Public read APIs return derived views (`VisibleRange`, `RangeAnalysisResult`, `DataQualityReport`) rather than mutable internal arrays.
- **Why:** Satisfies the requirement that raw series must not be exposed through global variables or DOM nodes, and prevents external callers from mutating internal sorted arrays and breaking binary-search invariants.

## ADR-007: No Invented Twelve Data Protocol in Batch 1

- **Decision:** `src/feeds/` defines only a transport-agnostic `MarketFeedAdapter` interface in Batch 1. No Twelve Data REST URLs, query parameters, or WebSocket JSON message schemas are guessed here.
- **Why:** Official feed instructions will be provided in a later batch. Keeping the adapter boundary clean ensures zero rework when the official Twelve Data spec arrives.
