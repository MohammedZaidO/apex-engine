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

## Production Bundle Audit (`npm run build`)

- **Runtime dependencies (`dependencies` in `package.json`):** `0`
- **Third-party charting libraries or frontend frameworks:** `0`
- **Production JS bundle:** `69.09 kB` raw / `20.62 kB` gzipped (includes portable core, Canvas 2D renderer, interaction controller, `MarketFeedManager`, `SyntheticFaultAdapter`, Data Integrity Lens, Fault Simulation Lab, and Intelligent Range Inspector)
- **Production CSS bundle:** `8.12 kB` raw / `2.09 kB` gzipped

## Security & Hygiene Audit
- Zero hardcoded API keys, credentials, or tokens in source or bundles.
- Zero `eval`, `new Function`, or unescaped user-supplied HTML interpolation.
- Raw market series kept in private closure/class fields (`#bars`), never exposed on `window` or DOM `data-*` attributes.
