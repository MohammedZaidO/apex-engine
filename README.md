# APEX Engine

**A reusable, zero-dependency financial charting SDK and live market intelligence terminal.**

Built in pure TypeScript and native Canvas 2D with a compiler-enforced zero-DOM portable core (`tsconfig.core.json`, `ES2022` only) designed for clean 1:1 porting to Flutter/Dart, an official Twelve Data REST + WebSocket integration behind a secure server-side gateway, and judge-facing market intelligence tools.

- **Public Production Demo (Simulated / Replay / API Lab):** [https://apex-engine-ie3a.vercel.app/](https://apex-engine-ie3a.vercel.app/)
- **Standalone SDK Artifacts (`npm run build:sdk`):** `21.08 kB` gzipped ESM · `17.89 kB` gzipped UMD · full `.d.ts` declarations · **`0` runtime dependencies**

---

## Architecture Overview

```
Browser / Host App (Vanilla JS, TS, React, Vue, Mobile WebView)
  └─ Public SDK API: createChart(container, options) -> ApexChartHandle
       ├─ src/core/        Zero-DOM pure TypeScript (SeriesStore, TimeScale, PriceScale,
       │                   ViewportManager, IntegrityTracker, RangeAnalyzer, compareRanges,
       │                   decimateCandlesOhlc) — compiles with lib: ["ES2022"] only
       ├─ src/renderer/    Two-layer DPR-aware native Canvas 2D renderer (rAF-coalesced)
       ├─ src/interaction/ Pointer pan, cursor-anchored zoom, touch pinch, keyboard, crosshair
       └─ src/feeds/       MarketFeedManager + TwelveDataAdapter + ReplayController + FaultAdapter
                                  │
                                  ▼ (HTTP / WS, ZERO API keys in browser)
                     server/gateway.mjs (Node)
                       - TWELVE_DATA_API_KEY strictly server-side
                       - Single shared upstream Twelve Data WebSocket (10s heartbeats)
                       - Symbol/TF allowlists, 20s TTL cache, 1.5s pacing, rate limit
                                  │
                                  ▼ (HTTPS / WSS)
                     Official Twelve Data REST + WebSocket API
```

---

## Signature Differentiators

1. **Data Integrity Lens + Deterministic Market Replay:** Honestly classifies gaps (`expected_closure`, `confirmed_missing`, `unknown_coverage`), tracks duplicate / out-of-order / historical correction events with a 5-question plain-English breakdown, and provides a zero-leakage timeline replay lab (`SIMULATED REPLAY`).
2. **Intelligent Range Inspector + Comparative Range Intelligence (`Range A vs B`):** Deterministic return, max drawdown (with exact UTC peak/trough), unannualized realized volatility, coverage ratio, compatibility warnings, and versioned AI-agent JSON (`schemaVersion: "1.0.0"`) via `getRangeAnalysis()` and `compareRanges()`.
3. **Adaptive OHLC-Preserving Viewport Decimation:** Preserves exact first `open`, highest `high`, lowest `low`, last `close`, and `volume` sum when zoomed out densely (`VISUAL AGG · Nx OHLC`), while keeping analytics strictly on raw underlying bars.
4. **Interactive Developer Playground (`API Lab`):** Live multi-instance `createChart()` sandbox inside the terminal with real `UpdateReceipt` inspection and `destroy()` / recreate verification.

---

## Quick Start

```bash
npm install
npm run typecheck:core   # Compiler-enforced zero-DOM check (ES2022 only)
npm run typecheck        # Strict workspace TypeScript check
npm test                 # 63/63 automated tests across 15 suites (Vitest)
npm run build            # Production reference terminal build
npm run build:sdk        # Standalone ESM + UMD + .d.ts SDK build
npm run benchmark        # Reproducible 1k / 10k / 100k core scale benchmarks
```

### Local Live Twelve Data Demonstration (2 Terminals)
```bash
# Terminal 1 — Secure server-side gateway (keeps TWELVE_DATA_API_KEY off the browser)
TWELVE_DATA_API_KEY="<your-twelve-data-key>" npm run gateway

# Terminal 2 — Reference terminal
npm run dev
# Open http://localhost:5173/?mode=live (or click "Connect Live" in the top bar)
```

---

## Submission Package & Documentation

| Deliverable | Location |
| --- | --- |
| Official Judging Compliance Matrix | [docs/JUDGING_MATRIX.md](docs/JUDGING_MATRIX.md) |
| Live Demo Script (3-Min) & Technical Q&A | [docs/DEMO_AND_JUDGING.md](docs/DEMO_AND_JUDGING.md) |
| Judge-Accessible Live Gateway Architecture | [docs/LIVE_DEMO_ARCHITECTURE.md](docs/LIVE_DEMO_ARCHITECTURE.md) |
| Reproducible Benchmarks & Browser Telemetry | [docs/BENCHMARKS.md](docs/BENCHMARKS.md) |
| System Architecture & Engineering ADRs | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) · [docs/DECISIONS.md](docs/DECISIONS.md) |
| Competitive & Design Research | [docs/RESEARCH.md](docs/RESEARCH.md) · [docs/DESIGN.md](docs/DESIGN.md) |
| Public API Reference & Analytics JSON Schema | [docs/API_REFERENCE.md](docs/API_REFERENCE.md) · [docs/ANALYTICS_SCHEMA.md](docs/ANALYTICS_SCHEMA.md) |
| Flutter / Dart Portability Guide & Shared Fixtures | [docs/FLUTTER_PORTABILITY.md](docs/FLUTTER_PORTABILITY.md) · [tests/fixtures/portable-core-fixtures.json](tests/fixtures/portable-core-fixtures.json) |
| Examples (Vanilla JS, TypeScript, Multi-Instance, Standalone SDK) | `examples/vanilla-js/`, `examples/typescript/`, `examples/multi-instance/`, `examples/sdk-standalone/` |
| Full Engineering Progress Log | [docs/PROGRESS.md](docs/PROGRESS.md) |

---

## Security Boundaries & Known Limitations

- **Zero credential exposure:** `TWELVE_DATA_API_KEY` is bound exclusively to `server/gateway.mjs`. Zero `VITE_` secret variables, zero credentials in client requests, bundles, source maps, or Git history.
- **Public Vercel mode separation:** The public Vercel deployment intentionally runs explicitly labelled `SIMULATED STREAM` and `SIMULATED REPLAY` modes (no persistent WebSocket server on static edge, no unapproved public redistribution of licensed market data). Mode switching is always explicit — never silent.
- **Provider semantics honesty:** Twelve Data live `price` events do not supply per-trade `sequenceId` or incremental tick volume (`day_volume` is cumulative daily volume and is never summed as per-tick volume). Duplicate detection uses fingerprint fallback and live volume reconciles via authoritative historical candles; `1s` history is disabled in live mode rather than fabricated from `1m` OHLC.
- **Flutter/Dart execution:** Core portability is enforced by `tsc -p tsconfig.core.json` (zero DOM) and verified against language-agnostic JSON fixtures (`tests/fixtures/portable-core-fixtures.json`); `dart` SDK is not installed on the build VM, so Dart execution is not claimed.
