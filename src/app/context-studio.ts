import type { AnalysisContextSnapshot, Base100Point, CandleProvenanceRecord } from '../api/index.ts';

function esc(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function fmtUtc(ms: number | null): string {
  if (ms === null) return '—';
  return new Date(ms).toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
}

/**
 * Pure native SVG renderer for Base-100 normalized A vs B comparison curves.
 * Zero third-party libraries. Breaks path segments whenever `gapBefore === true`
 * (never interpolates across missing intervals) and labels normalized progress distinct from raw UTC.
 */
export function renderBase100ComparisonSvg(
  curveA: readonly Base100Point[],
  curveB: readonly Base100Point[],
): string {
  const all = [...curveA, ...curveB];
  if (all.length === 0) return '';

  let minV = 100;
  let maxV = 100;
  for (const p of all) {
    if (p.base100 < minV) minV = p.base100;
    if (p.base100 > maxV) maxV = p.base100;
  }
  const pad = Math.max(0.5, (maxV - minV) * 0.12);
  minV -= pad;
  maxV += pad;
  const span = Math.max(0.0001, maxV - minV);

  const W = 240;
  const H = 88;
  const toX = (prog: number) => 6 + prog * (W - 12);
  const toY = (v: number) => H - 8 - ((v - minV) / span) * (H - 16);

  const buildPath = (pts: readonly Base100Point[]) => {
    let d = '';
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i]!;
      const cmd = i === 0 || p.gapBefore ? 'M' : 'L';
      d += `${cmd}${toX(p.progress).toFixed(1)},${toY(p.base100).toFixed(1)} `;
    }
    return d.trim();
  };

  const y100 = toY(100).toFixed(1);
  return `
    <div style="margin:6px 0;padding:6px;background:#0b0e11;border:1px solid #232a35;border-radius:4px;">
      <div style="display:flex;justify-content:space-between;font-size:10px;color:#8b949e;margin-bottom:3px;">
        <span>Base-100 Curve (0% → 100% progress)</span>
        <span><strong style="color:#2dd4bf;">— A</strong> · <strong style="color:#f59e0b;">— B</strong></span>
      </div>
      <svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" role="img" aria-label="Base-100 normalized comparison of Range A versus Range B">
        <line x1="6" y1="${y100}" x2="${W - 6}" y2="${y100}" stroke="#2b3442" stroke-dasharray="3,3" stroke-width="1"/>
        ${curveA.length > 0 ? `<path d="${buildPath(curveA)}" fill="none" stroke="#2dd4bf" stroke-width="1.6"/>` : ''}
        ${curveB.length > 0 ? `<path d="${buildPath(curveB)}" fill="none" stroke="#f59e0b" stroke-width="1.6"/>` : ''}
      </svg>
      <div style="font-size:9.5px;color:#5a6472;line-height:1.3;">
        Normalized progress axis (distinct from raw UTC timestamps). Missing intervals break the line rather than interpolating.
      </div>
    </div>
  `;
}

/**
 * Renders the Market Event Microscope (contextual candle provenance card).
 */
export function renderMicroscopeCard(prov: CandleProvenanceRecord | null, precision: number): string {
  if (!prov || !prov.candle) {
    return `
      <div class="apex-microscope" style="margin-top:8px;padding:8px;background:#12161c;border:1px solid #232a35;border-radius:4px;">
        <h3 class="apex-section-title" style="margin:0 0 4px 0;color:#2dd4bf;">Market Event Microscope</h3>
        <p class="apex-muted-note" style="margin:0;">Click any candle on the chart to inspect its provenance (snapshot vs live-derived, finality, delayed-close protection, and corrections).</p>
      </div>
    `;
  }

  const c = prov.candle;
  const eventsHtml =
    prov.events.length === 0
      ? '<div class="apex-muted-note">No retained events for this candle.</div>'
      : prov.events
          .slice()
          .reverse()
          .slice(0, 6)
          .map(
            (ev) => `
          <div style="padding:4px 0;border-bottom:1px solid #1d242e;font-size:10.5px;">
            <div style="display:flex;justify-content:space-between;color:#e6edf3;">
              <strong>${esc(ev.kind.replaceAll('_', ' '))}</strong>
              <span style="color:#8b949e;font-family:var(--apex-font-mono);">${fmtUtc(ev.timestampMs).slice(11, 19)}</span>
            </div>
            <div style="color:#8b949e;">${esc(ev.effect)}</div>
          </div>`,
          )
          .join('');

  return `
    <div class="apex-microscope" style="margin-top:8px;padding:8px;background:#12161c;border:1px solid #232a35;border-radius:4px;">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;">
        <h3 class="apex-section-title" style="margin:0;color:#2dd4bf;">Market Event Microscope</h3>
        <button type="button" id="apex-copy-provenance" class="apex-btn">Copy JSON</button>
      </div>
      <div class="apex-kv-grid">
        <span class="apex-kv-label">Candle UTC</span>
        <span class="apex-kv-val">${fmtUtc(prov.timestampMs).slice(0, 19)}</span>
        <span class="apex-kv-label">OHLC</span>
        <span class="apex-kv-val">${c.open.toFixed(precision)} / ${c.high.toFixed(precision)} / ${c.low.toFixed(precision)} / ${c.close.toFixed(precision)}</span>
        <span class="apex-kv-label">Origin</span>
        <span class="apex-kv-val">${esc(prov.origin ?? 'unknown')}</span>
        <span class="apex-kv-label">Finality</span>
        <span class="apex-kv-val">${esc(prov.finality)}</span>
        <span class="apex-kv-label">Evidence</span>
        <span class="apex-kv-val">${esc(prov.evidenceStatus)}</span>
        <span class="apex-kv-label">Updates / Dup / Corr</span>
        <span class="apex-kv-val">${prov.counts.acceptedUpdates} / ${prov.counts.duplicateEvents} / ${prov.counts.corrections}</span>
        <span class="apex-kv-label">Delayed-Close Prot.</span>
        <span class="apex-kv-val">${prov.counts.delayedCloseProtected}</span>
      </div>
      <div style="margin-top:6px;">${eventsHtml}</div>
      ${prov.limitations.map((l) => `<p class="apex-muted-note" style="margin:4px 0 0 0;font-size:10px;">Note: ${esc(l)}</p>`).join('')}
    </div>
  `;
}

/**
 * Renders the Agent Context Studio tab (Priority 8).
 */
export function renderAgentContextStudio(ctx: AnalysisContextSnapshot): string {
  const jsonText = JSON.stringify(ctx, null, 2);
  const ra = ctx.rangeAnalysis?.metrics;
  const vanillaSnippet = `import { createChart } from 'apex-engine';\nconst chart = createChart(document.getElementById('chart'));\nconst ctx = chart.getAnalysisContext({ sourceMode: '${ctx.source.mode}' });\nconsole.log(ctx.schemaVersion, ctx.rangeAnalysis?.metrics.returnPct);`;

  return `
    <h2 class="apex-section-title">Agent Context Studio</h2>
    <p class="apex-muted-note" style="margin:0 0 8px 0;">
      Deterministic, versioned analytical context (<code>schemaVersion: "${ctx.schemaVersion}"</code>) for developers and AI agents. Zero LLM calls, zero raw licensed tick dumps.
    </p>
    <div class="apex-kv-grid">
      <span class="apex-kv-label">Mode / Source</span>
      <span class="apex-kv-val">${esc(ctx.source.mode)} · ${esc(ctx.source.exchange ?? 'local')}</span>
      <span class="apex-kv-label">Symbol / TF</span>
      <span class="apex-kv-val">${esc(ctx.source.symbol)} · ${ctx.source.timeframe}</span>
      <span class="apex-kv-label">Stored Bars</span>
      <span class="apex-kv-val">${ctx.candleSummary.totalStoredBars}</span>
      <span class="apex-kv-label">Range Return</span>
      <span class="apex-kv-val">${ra?.returnPct !== null && ra?.returnPct !== undefined ? `${ra.returnPct.toFixed(2)}%` : '—'}</span>
      <span class="apex-kv-label">Coverage</span>
      <span class="apex-kv-val">${ctx.dataQuality.summary.coverageRatio !== null ? `${(ctx.dataQuality.summary.coverageRatio * 100).toFixed(1)}%` : 'UNKNOWN'}</span>
    </div>
    <div class="apex-actions-row" style="margin-top:8px;">
      <button type="button" id="apex-ctx-copy" class="apex-btn apex-btn-outline">Copy Context JSON</button>
      <button type="button" id="apex-ctx-download" class="apex-btn apex-btn-outline">Download JSON</button>
    </div>
    <details open style="margin-top:8px;">
      <summary class="apex-muted-note" style="cursor:pointer;">JSON Preview (${(jsonText.length / 1024).toFixed(1)} kB)</summary>
      <pre class="apex-json-preview" style="max-height:190px;overflow:auto;">${esc(jsonText)}</pre>
    </details>
    <details style="margin-top:6px;">
      <summary class="apex-muted-note" style="cursor:pointer;">SDK &amp; Agent Integration Example (JS / TS)</summary>
      <pre class="apex-json-preview">${esc(vanillaSnippet)}</pre>
      <p class="apex-muted-note" style="font-size:10px;margin:4px 0 0 0;">
        Pass <code>chart.getAnalysisContext()</code> as structured tool output to any agent so it reads verified return, drawdown, volatility, coverage, and provenance without scraping pixels.
      </p>
    </details>
  `;
}

/**
 * Renders the contextual Help & Shortcuts popover content (Priority 5).
 */
export function renderHelpModalContent(): string {
  return `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
      <h2 class="apex-section-title" style="margin:0;color:#2dd4bf;">APEX Engine — Quick Guide &amp; Shortcuts</h2>
      <button type="button" id="apex-help-close" class="apex-btn">Close</button>
    </div>
    <div class="apex-kv-grid" style="margin-bottom:8px;">
      <span class="apex-kv-label">Pan / Zoom</span>
      <span class="apex-kv-val">Drag / Wheel (or Pinch)</span>
      <span class="apex-kv-label">Inspect Candle</span>
      <span class="apex-kv-val">Click any bar → Microscope</span>
      <span class="apex-kv-label">Select Range</span>
      <span class="apex-kv-val">Shift + Drag (or press R)</span>
      <span class="apex-kv-label">Integrity Lens</span>
      <span class="apex-kv-val">Press I</span>
      <span class="apex-kv-label">Jump to Live</span>
      <span class="apex-kv-val">Press End</span>
      <span class="apex-kv-label">Toggle Help</span>
      <span class="apex-kv-val">Press ?</span>
    </div>
    <p class="apex-muted-note" style="margin:0 0 6px 0;font-size:11px;">
      <strong>Metrics:</strong> Return = first open → last close. Max Drawdown = peak high → subsequent trough low. Volatility = unannualized per-bar log-return standard deviation. Coverage = observed / expected bars.
    </p>
    <p class="apex-muted-note" style="margin:0 0 8px 0;font-size:11px;">
      <strong>Modes:</strong> <code>LIVE — TWELVE DATA</code> connects via your local secure gateway (zero keys in browser). <code>SIMULATED STREAM</code> and <code>SIMULATED REPLAY</code> are deterministic synthetic feeds for testing and public demo use.
    </p>
    <div style="margin:8px 0;padding:8px;background:#0b0e11;border:1px solid #232a35;border-radius:4px;">
      <div style="font-size:10.5px;font-weight:700;color:#2dd4bf;margin-bottom:5px;text-transform:uppercase;letter-spacing:0.05em;">Optional 7-Step Judge Walkthrough</div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:4px;">
        <button type="button" class="apex-btn apex-btn-outline" data-walk="1">1. Chart View</button>
        <button type="button" class="apex-btn apex-btn-outline" data-walk="2">2. Provenance</button>
        <button type="button" class="apex-btn apex-btn-outline" data-walk="3">3. Integrity</button>
        <button type="button" class="apex-btn apex-btn-outline" data-walk="4">4. Compare A/B</button>
        <button type="button" class="apex-btn apex-btn-outline" data-walk="5">5. Agent JSON</button>
        <button type="button" class="apex-btn apex-btn-outline" data-walk="6">6. Replay Lab</button>
        <button type="button" class="apex-btn apex-btn-outline" data-walk="7" style="grid-column:span 2;">7. Open API Lab &amp; SDK Evidence</button>
      </div>
    </div>
    <div class="apex-actions-row">
      <button type="button" id="apex-help-reset-view" class="apex-btn apex-btn-outline">Reset Chart View</button>
    </div>
  `;
}
