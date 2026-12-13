# APEX Engine — Public API Reference

## Entry Point

```ts
import { createChart } from 'apex-engine';

const chart = createChart(document.getElementById('chart')!, {
  timeframe: '1m',
  renderMode: 'candlestick',
});
```

## `ApexChartHandle` Methods

| Method | Description |
| --- | --- |
| `setSeries(descriptor)` | Sets active instrument metadata (`id`, `symbol`, `currency`, `pricePrecision`, optional `calendar`). |
| `setHistory(candles, options?)` | Loads historical OHLCV bars (`mode: 'replace' \| 'prepend'`, `preserveVisibleRange`, `timeframe`). Returns `HistoryLoadReceipt`. |
| `pushUpdate(event)` | Pushes a `TickEvent` or `CandleUpdateEvent` (`kind: 'candle' \| 'correction'`). Returns `UpdateReceipt` (`accepted \| duplicate \| out_of_order \| corrected \| rejected`). |
| `setTimeframe(timeframe)` | Sets active bar timeframe (`1s` through `1d`). |
| `setRenderMode(mode)` | Switches between `'candlestick'` and `'line'`. |
| `setPriceScaleMode(mode)` | Switches between `'linear'`, `'logarithmic'`, and `'percentage'`. |
| `setAutoScalePrice(enabled)` | Enables or disables automatic vertical price fitting. |
| `setVisibleRange(range)` | Moves/zooms viewport to `{ fromMs, toMs }`. |
| `getVisibleRange()` | Returns `{ fromMs, toMs, logical: { fromIndex, toIndex } }` or `null`. |
| `jumpToLive()` / `isAtLiveEdge()` | Returns viewport to the live right edge / checks if following live. |
| `setIntegrityLensVisible(visible)` | Toggles Data Integrity Lens gap bands on the Canvas. |
| `setRangeSelectionMode(enabled)` | Toggles interactive range-selection drag mode. |
| `setSelectedRange(range \| null)` | Programmatically sets or clears the highlighted range and returns `RangeAnalysisResult \| null`. |
| `resize(width?, height?)` | Resizes Canvas 2D backing store (DPR-aware); auto-measures container when omitted. |
| `subscribe(event, listener)` | Subscribes to `'visibleRangeChange' \| 'crosshairMove' \| 'dataQualityEvent' \| 'rangeSelected' \| 'connectionStateChange' \| 'error'`. Returns `Unsubscribe`. |
| `getRangeAnalysis(range)` | Computes deterministic `RangeAnalysisResult` (`schemaVersion: "1.0.0"`). |
| `getDataQuality(range?)` | Computes structured `DataQualityReport` (`schemaVersion: "1.0.0"`). |
| `setConnectionState(state)` | Updates feed health (`'connected' \| 'reconnecting' \| 'stale' \| 'disconnected'`). |
| `destroy()` | Idempotent complete cleanup: disconnects `ResizeObserver`, aborts all DOM listeners, cancels `rAF`, clears private buffers, zeros canvas backing store, removes injected DOM nodes. |

## Data Encapsulation & Honest Security Boundary

- Raw candle arrays live strictly inside private class fields (`#bars`) inside `SeriesStore`, owned by the `createChart()` closure.
- APEX Engine **never** attaches raw series to `window`, `globalThis`, or DOM `data-*` attributes.
- **Honest security note:** Any market data delivered to a web browser is ultimately accessible to that browser's user via DevTools network/memory inspection. Private encapsulation prevents accidental global leaks, cross-instance pollution, and external mutation of internal sorted invariants — it is not DRM.
