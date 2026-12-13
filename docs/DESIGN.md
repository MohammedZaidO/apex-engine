# APEX Engine — Design System Specification

## 1. Visual Direction

APEX is a **professional financial terminal**, not a marketing page or generic card dashboard. The chart canvas occupies the dominant share of the viewport (~80%+ on desktop), framed by compact, low-glare graphite-black chrome.

**Design references (via Mobbin):**
- [Uniswap Token Chart (Web)](https://mobbin.com/screens/7bae635e-b696-4b2b-8899-e9ae638202ca?utm_source=other&utm_medium=ai-assistant&utm_source_platform=mcp) — Dominant dark chart canvas, right-aligned price axis, compact bottom timeframe strip, single contextual side panel.
- [Tines Dark Monitoring View (Web)](https://mobbin.com/screens/155425a1-3a8c-45e0-b1e8-41b526c9a665?utm_source=other&utm_medium=ai-assistant&utm_source_platform=mcp) — High-contrast graphite-black surfaces, restrained emerald/teal signal accents, crisp inline telemetry strip, zero decorative clutter.

---

## 2. Color Tokens

| Token | Hex | Role |
| --- | --- | --- |
| `--apex-bg-canvas` | `#0B0E11` | Primary chart canvas background (graphite-black) |
| `--apex-bg-surface` | `#12161C` | Compact toolbar & contextual inspector panel |
| `--apex-bg-elevated` | `#191F28` | Hover states, active buttons, tooltips |
| `--apex-border` | `#232A35` | 1px hairline dividers, panel seams |
| `--apex-grid` | `#171D26` | Subtle chart gridlines (low visual noise) |
| `--apex-text-primary` | `#E6EDF3` | Active prices, symbol ticker, primary metrics |
| `--apex-text-secondary` | `#8B949E` | Axis labels, timestamps, secondary metadata |
| `--apex-text-muted` | `#5A6472` | Disabled states, expected market closures |
| `--apex-accent-teal` | `#2DD4BF` | Active selection, Range Inspector box, focus ring |
| `--apex-bull` | `#10B981` | Positive candle / positive return (restrained emerald) |
| `--apex-bear` | `#EF4444` | Negative candle / negative return / disconnected error |
| `--apex-warn` | `#F59E0B` | Data Integrity Lens warnings (`confirmed_missing`, `stale`, `out_of_order`) |

**Strict color rules:**
- No neon glows, multi-stop gradients, or glassmorphism cards.
- Red (`--apex-bear`) and amber (`--apex-warn`) are reserved exclusively for negative price movement, errors, and data-quality warnings.

---

## 3. Typography & Numeric Precision

- **UI sans:** `Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`
- **Numeric / monospace:** `"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace`
- **Mandatory tabular numerals:** `font-variant-numeric: tabular-nums` on every price, OHLCV readout, timestamp, axis tick, and Range Inspector metric so live ticks never cause horizontal jitter.
- **Scale:**
  - Compact toolbar labels: `12px` / `16px` line-height
  - Axis ticks & crosshair badges: `11px` monospace
  - Symbol header & live price: `15px–18px` semi-bold tabular
  - Inspector metrics: `13px` monospace values, `11px` uppercase tracked labels (`0.04em`)

---

## 4. Layout Architecture

```text
+-------------------------------------------------------------------+
| Top Bar (40px): Symbol | Live Price | Timeframes | Lens | Range   |
+---------------------------------------------------+---------------+
|                                                   | Contextual    |
|                                                   | Inspector     |
|               CANVAS CHART HERO                   | (280px,       |
|            (dominant viewport area)               |  collapsible) |
|                                                   |               |
|  [OHLCV hover strip]              [Price Axis]    | - Range Stats |
|  [Time Axis + Integrity Markers]                  | - Integrity   |
+---------------------------------------------------+---------------+
| Status Bar (24px): Feed state | Coverage % | Latency | FPS (dev)  |
+-------------------------------------------------------------------+
```

- **Contextual Inspector:** Collapsed by default until the user activates Range Inspector or Data Integrity Lens (or toggles it manually), maximizing chart area.
- **Responsive Mobile Layout (`< 768px`):**
  - Top bar wraps into two compact rows (Symbol + Live Price; Timeframes + Lens/Range toggles).
  - Contextual Inspector slides up as a compact bottom drawer (`max-height: 40vh`) rather than squeezing the chart horizontally.
  - Touch targets minimum `40px × 40px` for toolbar controls; native single-finger pan and two-finger pinch-zoom on the canvas.

---

## 5. Accessibility & Motion

- **Keyboard navigation:**
  - `ArrowLeft` / `ArrowRight`: Pan viewport (or step crosshair when inspecting)
  - `+` / `-`: Zoom in / out around viewport center
  - `1`–`6`: Switch common timeframes
  - `I`: Toggle Data Integrity Lens
  - `R`: Toggle Range Inspector mode; `Escape` clears selection
  - Visible `2px solid var(--apex-accent-teal)` focus ring on all interactive controls.
- **Motion discipline:**
  - Zero decorative animations.
  - Respect `@media (prefers-reduced-motion: reduce)` by disabling any CSS panel transitions.
  - Canvas rendering updates strictly on `requestAnimationFrame` when dirty — zero idle CPU burn.
