# APEX Engine — Batch 13 UX Audit & Design Decision Log

## 1. Real Baseline Measurements (`v1.0.0-rc1`, Live Vercel Production)
Captured via `scripts/batch13-ux-audit.mjs` in Chrome (`2.00×` DPR):

| Viewport | Baseline Topbar Height | Chart Height | Chart Area Ratio | Horizontal Overflow |
| --- | --- | --- | --- | --- |
| `1920 × 1080` | `40 px` | `1014 px` | `93.9%` | `0 px` |
| `1440 × 900` | `40 px` | `834 px` | `92.7%` | `0 px` |
| `1280 × 720` | `68 px` | `626 px` | `86.9%` | `0 px` |
| `768 × 1024` | `121 px` | `877 px` | `85.6%` | `0 px` |
| `390 × 844` | `121 px` | `697 px` | `82.6%` | `0 px` |

## 2. Verified Usability Issues Observed in Screenshots
1. **Mobile (`390×844`) right-edge clipping in topbar:** Row 1 price delta (`+0.10%`) and row 2 `%` price-scale button clipped slightly against the right viewport edge when wrapped.
2. **First-time orientation:** OHLC strip starts as `O— H— L— C— V—` until pointer hover, and first-time users had no lightweight, dismissible cue explaining candle inspection, `Shift+Drag` range selection, or mode switching.
3. **Replay discoverability:** Deterministic Replay was nested inside `Integrity Lens → Enter Replay` rather than surfaced cleanly alongside **Explore** and **API Lab** (Hick's Law + Recognition over Recall).
4. **No contextual candle provenance:** Users could inspect aggregate series integrity, but clicking an individual candle did not reveal its provenance (snapshot vs live-derived, finalized vs incomplete, delayed-close protection, corrections).
5. **Comparative & agent export friction:** `compareRanges()` displayed numeric deltas without a visual Base-100 comparison curve, and JSON exports lacked a unified `getAnalysisContext()` studio with human summary, Download JSON, and Vanilla JS / TypeScript / Agent integration snippets.

## 3. Targeted Design Decisions (Evidence-Informed)
- **3 Clear Top-Level Experiences (`Explore | Replay | API Lab`):** Clean segmented experience switcher in the topbar keeping chart space dominant (`>90%` on `1440×900` / `1920×1080`).
- **Dismissible Non-Blocking First-Use Strip + `?` Help Popover:** Persisted in `localStorage`, zero blocking modals, keyboard-accessible (`?` shortcut), with plain-language metric definitions, shortcuts, and one-click **Reset View**.
- **Market Event Microscope:** Bounded zero-DOM provenance tracker (`src/core/provenance.ts`) surfaced on candle click without inventing historical tick timelines from OHLC snapshots.
- **Native SVG Base-100 Comparison Curve:** Zero third-party libraries, strictly raw-bar calculations, explicit gaps (never interpolated across missing intervals), distinct normalized coordinates from raw timestamps.
- **Agent Context Studio + Developer Evidence Panel:** Unified `getAnalysisContext()` export inside the inspector and a compact, honest **Developer Evidence** section inside `API Lab` separating baseline benchmarks from current-session telemetry.
