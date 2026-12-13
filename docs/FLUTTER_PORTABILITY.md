# APEX Engine — Flutter / Dart Portability Guide

## Why Portability Is Guaranteed (Not Just Promised)

`src/core/` is compiled independently via `tsconfig.core.json` with `"lib": ["ES2022"]` — **excluding `DOM` and `DOM.Iterable`**. Any accidental reference to `window`, `document`, `HTMLCanvasElement`, or `requestAnimationFrame` fails `npm run typecheck:core` immediately.

## 1:1 Module Translation Map

| TypeScript Module (`src/core/`) | Dart / Flutter Target | Translation Notes |
| --- | --- | --- |
| `contracts/*.ts` | `lib/core/contracts.dart` (`sealed class` + `@immutable`) | `EpochMs` → `int` (64-bit safe in Dart VM); prices → `double` |
| `validation.ts` | `lib/core/validation.dart` | Direct port; `double.isFinite`, `timestampMs >= 0` |
| `aggregation.ts` | `lib/core/aggregation.dart` | Pure loop over sorted `List<Candle>` |
| `series-store.ts` | `lib/core/series_store.dart` | Private `_bars` list or `Float64List` columnar buffers; identical binary search |
| `scales.ts` | `lib/core/scales.dart` | Identical `indexToX`, `xToIndex`, `priceToY`, `yToPrice`, `computeNiceStep` |
| `viewport.ts` | `lib/core/viewport.dart` | Identical `rightOffsetBars` + cursor-anchored `zoomAtPixel` math |
| `integrity.ts` | `lib/core/integrity.dart` | Identical 3-state `classifyBarGap` & bounded event queue |
| `analytics.ts` | `lib/core/analytics.dart` | Emits byte-compatible `schemaVersion: "1.0.0"` JSON |

## Browser vs Flutter Layer Replacement

- **Renderer (`src/renderer/canvas-renderer.ts`) → Flutter `CustomPainter`:**
  - `ctx.fillRect` → `canvas.drawRect`
  - `ctx.moveTo` / `ctx.lineTo` / `ctx.stroke` → `Path` + `canvas.drawPath`
  - `ctx.fillText` → `TextPainter`
  - `devicePixelRatio` is handled automatically by Flutter's logical pixel coordinate system.
- **Interaction (`src/interaction/controller.ts`) → Flutter `GestureDetector` / `Listener`:**
  - `onScaleUpdate` maps directly to `viewport.panByPixels(dx)` and `viewport.zoomAtPixel(focalX, scaleDelta)`.
  - `onLongPressMoveUpdate` maps directly to crosshair inspection.
- **Shared Test Vectors:**
  - Export JSON fixtures from `tests/core/` (candles + updates + expected `RangeAnalysisResult` and `DataQualityReport`) and run the exact same assertions in `flutter test` to verify cross-platform parity.
