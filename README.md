# APEX Engine

**Market intelligence. Engineered from the ground up.**

APEX Engine is a lean, zero-dependency financial charting engine written in pure TypeScript and native Canvas 2D, designed with a strictly portable core that compiles without DOM or browser APIs so it can be ported cleanly to mobile platforms such as Flutter/Dart.

## Differentiators

1. **Data Integrity Lens** — Surfaces connection health, duplicate/out-of-order updates, historical corrections, and honest gap classification (`expected_closure`, `confirmed_missing`, `unknown_coverage`) directly on the chart.
2. **Intelligent Range Inspector** — Turns any selected time interval into deterministic analytical evidence (return, max drawdown, realized volatility, price range, observation count, data coverage) via both an in-chart inspector and a versioned JSON API (`getRangeAnalysis()`) for developers and AI agents.

## Project Status (All 8 Batches Completed)

- **Core & Renderer:** Compiler-enforced zero-DOM portable core (`tsconfig.core.json`, ES2022 only) + native two-layer DPR-aware Canvas 2D renderer (candlesticks, line, volume, linear/log/percentage scales, crosshair, pan/zoom/touch/keyboard).
- **Real-Time Market Infrastructure:** `MarketFeedManager` with history/live race buffering, `AbortController` request cancellation, bounded exponential reconnect backoff, post-reconnect backfill reconciliation, and stale-stream watchdog. Includes deterministic `SyntheticFaultAdapter` (visibly labelled `SIMULATED STREAM`); official Twelve Data adapter plugs cleanly into `src/feeds/` once credentials/protocol spec are supplied.
- **Two Signature Innovations:** Integrated **Data Integrity Lens + Fault Simulation Lab** and **Intelligent Range Inspector + AI-Agent JSON (`schemaVersion: "1.0.0"`)**.
- **Measured Performance:** `20.62 kB` gzipped JS bundle (`0` runtime dependencies); `100,000` bars loaded in `~24–28 ms`, `10,000` sequential live ticks ingested in `~9–15 ms` (`npm run benchmark`); `31/31` automated tests passing across `6` suites (including 50× create/destroy lifecycle & multi-instance isolation).

## Architecture, Docs & Examples

- [Competitive & Design Research](docs/RESEARCH.md)
- [System Architecture](docs/ARCHITECTURE.md)
- [Engineering Decisions (ADRs)](docs/DECISIONS.md)
- [Product Specification](docs/PRODUCT.md)
- [Design System](docs/DESIGN.md)
- [Public API Reference](docs/API_REFERENCE.md)
- [Analytical JSON Schema (`1.0.0`)](docs/ANALYTICS_SCHEMA.md)
- [Flutter / Dart Portability Guide](docs/FLUTTER_PORTABILITY.md)
- [Performance Benchmarks & Bundle Audit](docs/BENCHMARKS.md)
- [Live Demo Script & Judging Q&A](docs/DEMO_AND_JUDGING.md)
- [Progress Log](docs/PROGRESS.md)
- Examples: `examples/vanilla-js/index.html`, `examples/typescript/basic.ts`, `examples/multi-instance/index.html`

## Quick Start

```bash
npm install
npm run typecheck:core   # Verifies src/core compiles with ES2022 only (zero DOM APIs)
npm run typecheck        # Full workspace strict TypeScript check
npm test                 # Run unit & lifecycle tests (Vitest)
npm run benchmark        # Run reproducible 1k / 10k / 100k core benchmarks
npm run dev              # Start Vite dev server
npm run build            # Production build
```

## Technical Constraints

- Zero third-party charting libraries and zero frontend frameworks.
- Zero runtime dependencies in `src/core/`.
- Pure TypeScript, vanilla HTML/CSS, and native Canvas 2D.
- No API credentials in source code, commits, logs, or client bundles.
