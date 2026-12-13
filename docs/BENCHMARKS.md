# APEX Engine — Performance Benchmarks & Bundle Audit

Measured locally on Node `v22.24.0` (`linux x64`). Reproducible via:

```bash
npm run benchmark
```

## Core Engine Measurements

| Dataset Size | `setHistory` Load | 1,000× Visible Slice (118 bars/frame) | Full-Range `analyzeRange()` + Quality Report | 10,000 Sequential Live Ticks |
| --- | --- | --- | --- | --- |
| 1,000 bars | 1.63 ms | 9.19 ms (~0.009 ms/frame) | 1.04 ms | 16.70 ms |
| 10,000 bars | 8.42 ms | 7.26 ms (~0.007 ms/frame) | 3.75 ms | 9.95 ms |
| 100,000 bars | 27.68 ms | 33.04 ms (~0.033 ms/frame) | 40.24 ms | 13.44 ms |

## Real Browser Performance Measurements (`Chrome/156.0.8078.47`, Live Vercel Production)

Measured directly against `https://apex-engine-ie3a.vercel.app/` via Chrome DevTools Protocol (`node scripts/browser-bench.mjs https://apex-engine-ie3a.vercel.app/`) at `1440×900` (`2.00×` Retina DPR):

| Metric | Measured Result |
| --- | --- |
| First Paint (`first-paint`) | `312 ms` |
| First Contentful Paint (`first-contentful-paint`) | `388 ms` |
| Continuous Pan + Zoom `rAF` Interval (89 samples) | `p50: 16.7 ms` (~60 FPS) / `p95: 16.8 ms` (~60 FPS) / `p99: 33.4 ms` |
| Canvas 2D Paint Time (2.00× DPR, 77 visible bars) | `Last: 0.20 ms` / `p50: 0.30 ms` / `p95: 13.80 ms` / `p99: 19.30 ms` |
| Mobile (`390×844`) Horizontal Overflow | `0 px` |
| Console / Page Errors / `window.*apex*` Leaks | `0` / `0` / `0` |

## Production Bundle Audit (`npm run build`)

- **Runtime dependencies (`dependencies` in `package.json`):** `0`
- **Third-party charting libraries or frontend frameworks:** `0`
- **Production JS bundle:** `76.11 kB` raw / `22.57 kB` gzipped (includes portable core, Canvas 2D renderer, interaction controller, `MarketFeedManager`, `SyntheticFaultAdapter`, Data Integrity Lens + 5-Question Event Breakdown, Fault Simulation Lab, Intelligent Range Inspector, and Runtime Diagnostics panel)
- **Production CSS bundle:** `8.43 kB` raw / `2.15 kB` gzipped

## Security & Hygiene Audit
- Zero hardcoded API keys, credentials, or tokens in source or bundles.
- Zero `eval`, `new Function`, or unescaped user-supplied HTML interpolation.
- Raw market series kept in private closure/class fields (`#bars`), never exposed on `window` or DOM `data-*` attributes.
