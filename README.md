# APEX Engine

**Market intelligence. Engineered from the ground up.**

APEX Engine is a lean, zero-dependency financial charting engine written in pure TypeScript and native Canvas 2D, designed with a strictly portable core that compiles without DOM or browser APIs so it can be ported cleanly to mobile platforms such as Flutter/Dart.

## Differentiators

1. **Data Integrity Lens** — Surfaces connection health, duplicate/out-of-order updates, historical corrections, and honest gap classification (`expected_closure`, `confirmed_missing`, `unknown_coverage`) directly on the chart.
2. **Intelligent Range Inspector** — Turns any selected time interval into deterministic analytical evidence (return, max drawdown, realized volatility, price range, observation count, data coverage) via both an in-chart inspector and a versioned JSON API (`getRangeAnalysis()`) for developers and AI agents.

## Project Status

- **Batch 1 (Current):** Research, architecture, engineering decisions, design system, strict TypeScript + Vite + Vitest setup, pure portable core data contracts, and minimal verified entry point.
- **Batch 2 (Planned):** Portable core series store, scale math, viewport engine, and native Canvas 2D renderer.
- **Batch 3 (Planned):** Interaction controller, official Twelve Data feed adapter, Data Integrity Lens, and Intelligent Range Inspector.
- **Batch 4 (Planned):** Reference terminal polish, mobile touch hardening, leak/lifecycle audit, and measured benchmarks.

## Architecture & Documentation

- [Competitive & Design Research](docs/RESEARCH.md)
- [System Architecture & Flutter Portability](docs/ARCHITECTURE.md)
- [Engineering Decisions (ADRs)](docs/DECISIONS.md)
- [Product Specification](docs/PRODUCT.md)
- [Design System](docs/DESIGN.md)
- [Test & Verification Plan](docs/TEST_PLAN.md)

## Quick Start

```bash
npm install
npm run typecheck:core   # Verifies src/core compiles with ES2022 only (zero DOM APIs)
npm run typecheck        # Full workspace strict TypeScript check
npm test                 # Run unit tests (Vitest)
npm run dev              # Start Vite dev server
npm run build            # Production build
```

## Technical Constraints

- Zero third-party charting libraries and zero frontend frameworks.
- Zero runtime dependencies in `src/core/`.
- Pure TypeScript, vanilla HTML/CSS, and native Canvas 2D.
- No API credentials in source code, commits, logs, or client bundles.
