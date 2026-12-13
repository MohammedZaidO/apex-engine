import type {
  CandleProvenanceRecord,
  DataQualityReport,
  RangeAnalysisResult,
} from '../api/index.ts';

function esc(s: string): string {
  return s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

export function renderRangeStorytelling(
  analysis: RangeAnalysisResult,
  precision: number,
): string {
  const m = analysis.metrics;
  const retText =
    m.returnPct !== null
      ? m.returnPct >= 0
        ? `The price increased by ${m.returnPct.toFixed(2)}% (${m.returnAbsolute !== null ? `+${m.returnAbsolute.toFixed(precision)}` : ''}) between the beginning and end of your selected period.`
        : `The price decreased by ${Math.abs(m.returnPct).toFixed(2)}% (${m.returnAbsolute !== null ? m.returnAbsolute.toFixed(precision) : ''}) between the beginning and end of your selected period.`
      : 'Return is unavailable because the selected range does not contain enough valid price observations.';

  const ddText =
    m.maxDrawdownPct !== null
      ? `The largest decline from an earlier price peak inside this period was ${Math.abs(m.maxDrawdownPct).toFixed(2)}%.`
      : 'Maximum drawdown is unavailable for this selection.';

  const volText =
    m.realizedVolatilityPct !== null
      ? `Prices fluctuated by an average of ${m.realizedVolatilityPct.toFixed(3)}% per ${analysis.timeframe} interval (sample standard deviation of log returns, unannualized).`
      : 'Volatility requires at least 3 price intervals and is currently unavailable.';

  const covText =
    m.expectedObservationCount !== null && m.coverageRatio !== null
      ? `${m.observationCount} of ${m.expectedObservationCount} expected intervals were available (${(m.coverageRatio * 100).toFixed(1)}%). Complete coverage confirms no detected time gaps, not guaranteed upstream price accuracy.`
      : `${m.observationCount} intervals were observed; expected market-hours coverage is not fully known for this calendar.`;

  const retColor = m.returnPct !== null && m.returnPct >= 0 ? 'var(--apex-bull)' : 'var(--apex-bear)';
  const ddWidth = m.maxDrawdownPct !== null ? Math.min(100, Math.max(4, Math.abs(m.maxDrawdownPct) * 4)) : 0;
  const covWidth = m.coverageRatio !== null ? Math.min(100, Math.max(0, m.coverageRatio * 100)) : 0;

  return `
    <div class="apex-story-card" data-highlight-metric="return" title="Hover to highlight Start, End &amp; Return on chart" style="cursor:default;">
      <div class="apex-story-head">
        <span class="apex-story-label">Period Return</span>
        <span class="apex-story-value" style="color:${retColor};">${m.returnPct !== null ? `${m.returnPct >= 0 ? '+' : ''}${m.returnPct.toFixed(2)}%` : 'Unavailable'}</span>
      </div>
      <p class="apex-story-explain">${esc(retText)}</p>
    </div>

    <div class="apex-story-card" data-highlight-metric="drawdown" title="Hover to highlight Peak-to-Trough Drawdown on chart" style="cursor:default;">
      <div class="apex-story-head">
        <span class="apex-story-label">Largest Drop (Max Drawdown)</span>
        <span class="apex-story-value" style="color:var(--apex-bear);">${m.maxDrawdownPct !== null ? `${m.maxDrawdownPct.toFixed(2)}%` : 'Unavailable'}</span>
      </div>
      ${m.maxDrawdownPct !== null ? `<div style="height:5px;background:var(--apex-border);border-radius:3px;margin:4px 0 6px;overflow:hidden;"><div style="height:100%;width:${ddWidth.toFixed(1)}%;background:var(--apex-bear);"></div></div>` : ''}
      <p class="apex-story-explain">${esc(ddText)}</p>
    </div>

    <div class="apex-story-card">
      <div class="apex-story-head">
        <span class="apex-story-label">Price Fluctuation (Volatility)</span>
        <span class="apex-story-value">${m.realizedVolatilityPct !== null ? `${m.realizedVolatilityPct.toFixed(3)}%` : 'Unavailable'}</span>
      </div>
      <p class="apex-story-explain">${esc(volText)}</p>
    </div>

    <div class="apex-story-card">
      <div class="apex-story-head">
        <span class="apex-story-label">Data Availability</span>
        <span class="apex-story-value">${m.coverageRatio !== null ? `${(m.coverageRatio * 100).toFixed(1)}%` : 'Unknown'}</span>
      </div>
      ${m.coverageRatio !== null ? `<div style="height:5px;background:var(--apex-border);border-radius:3px;margin:4px 0 6px;overflow:hidden;"><div style="height:100%;width:${covWidth.toFixed(1)}%;background:var(--apex-accent-teal);"></div></div>` : ''}
      <p class="apex-story-explain">${esc(covText)}</p>
    </div>
  `;
}

export function renderUnderstandCandleCard(
  prov: CandleProvenanceRecord | null,
  precision: number,
): string {
  if (!prov || !prov.candle) {
    return `
      <div class="apex-story-card">
        <div class="apex-story-head">
          <span class="apex-story-label">Understand This Candle</span>
          <span style="font-size:11px;color:var(--apex-text-muted);">No candle selected</span>
        </div>
        <p class="apex-story-explain">Click any candle or point on the chart to see a visual breakdown of its opening, highest, lowest, and closing prices plus where the data came from.</p>
      </div>
    `;
  }

  const c = prov.candle;
  const isUp = c.close >= c.open;
  const color = isUp ? 'var(--apex-bull)' : 'var(--apex-bear)';
  const range = Math.max(c.high - c.low, 1e-9);
  const yFor = (p: number) => 16 + ((c.high - p) / range) * 68;
  const yHigh = yFor(c.high);
  const yLow = yFor(c.low);
  const yOpen = yFor(c.open);
  const yClose = yFor(c.close);
  const bodyTop = Math.min(yOpen, yClose);
  const bodyH = Math.max(4, Math.abs(yClose - yOpen));

  const finalityLabel =
    prov.finality === 'incomplete_live'
      ? 'Still forming (live)'
      : prov.finality === 'finalized'
        ? 'Finalized candle'
        : 'Status unknown';

  const simpleOrigin =
    prov.origin === 'historical_snapshot'
      ? 'Loaded as a completed historical OHLC bar. Individual trade ticks inside this interval are not available from historical snapshots.'
      : prov.origin === 'reconciled_history_and_live'
        ? `Started from history and updated by ${prov.counts.acceptedUpdates} live price update(s).`
        : `Built in real time from ${prov.counts.acceptedUpdates} live price update(s).`;

  const eventsHtml =
    prov.events.length > 0
      ? prov.events
          .map(
            (e) =>
              `<div style="font-size:10.5px;padding:3px 0;border-bottom:1px solid var(--apex-border);"><strong>${esc(e.kind)}</strong> · ${esc(e.effect)}</div>`,
          )
          .join('')
      : '<div style="font-size:10.5px;color:var(--apex-text-muted);">No retained intrabar events.</div>';

  return `
    <div class="apex-story-card" style="border-color:var(--apex-accent-teal);">
      <div class="apex-story-head">
        <span class="apex-story-label" style="color:var(--apex-accent-teal);">Understand This Candle</span>
        <span style="font-size:10.5px;font-weight:600;padding:2px 6px;border-radius:4px;background:var(--apex-bg-surface);border:1px solid var(--apex-border);">${esc(finalityLabel)}</span>
      </div>

      <svg viewBox="0 0 260 100" width="100%" height="100" role="img" aria-label="Selected candle OHLC visual breakdown" style="display:block;margin:6px 0;background:var(--apex-bg-surface);border:1px solid var(--apex-border);border-radius:6px;">
        <line x1="88" y1="${yHigh.toFixed(1)}" x2="88" y2="${yLow.toFixed(1)}" stroke="${color}" stroke-width="2" />
        <rect x="78" y="${bodyTop.toFixed(1)}" width="20" height="${bodyH.toFixed(1)}" rx="2" fill="${color}" />
        <text x="10" y="20" fill="var(--apex-text-secondary)" font-size="9.5">High: ${c.high.toFixed(precision)}</text>
        <text x="10" y="92" fill="var(--apex-text-secondary)" font-size="9.5">Low: ${c.low.toFixed(precision)}</text>
        <text x="112" y="34" fill="var(--apex-text-primary)" font-size="10" font-weight="600">Open: ${c.open.toFixed(precision)}</text>
        <text x="112" y="54" fill="${color}" font-size="10" font-weight="700">Close: ${c.close.toFixed(precision)}</text>
        <text x="112" y="74" fill="var(--apex-text-secondary)" font-size="9.5">Interval: ${esc(prov.timeframe)} · Vol: ${c.volume !== undefined ? Math.round(c.volume).toLocaleString() : 'N/A'}</text>
      </svg>

      <p class="apex-story-explain" style="margin-bottom:6px;">
        ${isUp ? 'Price finished higher than it opened during this interval.' : 'Price finished lower than it opened during this interval.'}
        ${esc(simpleOrigin)}
      </p>

      <details style="font-size:11px;color:var(--apex-text-secondary);">
        <summary style="cursor:pointer;font-weight:600;color:var(--apex-text-primary);">Technical provenance &amp; event timeline (${prov.events.length})</summary>
        <div style="margin-top:6px;">
          <div style="font-size:10.5px;margin-bottom:4px;">
            Source: <code>${esc(prov.sourceMode)}</code> · Evidence: <code>${esc(prov.evidenceStatus)}</code> · Dup: ${prov.counts.duplicateEvents} · Delayed-Close Protected: ${prov.counts.delayedCloseProtected} · Corrections: ${prov.counts.corrections}
          </div>
          ${eventsHtml}
          <div style="margin-top:6px;">
            <button type="button" id="apex-copy-provenance" class="apex-btn">Copy Provenance JSON</button>
          </div>
        </div>
      </details>
    </div>
  `;
}

export function renderDataQualityStory(report: DataQualityReport): string {
  const s = report.summary;
  const hasGaps = s.confirmedMissingBarCount > 0;
  const hasAnomalies = s.duplicateCount > 0 || s.outOfOrderCount > 0 || s.correctionCount > 0;

  const statusBadge =
    hasGaps || hasAnomalies
      ? '[!] Issues detected & tracked'
      : '[OK] No detected gaps or feed anomalies';

  const whatHappened = hasGaps
    ? `${s.confirmedMissingBarCount} expected time interval(s) were missing from the observed feed.`
    : hasAnomalies
      ? `The engine automatically handled ${s.duplicateCount} duplicate, ${s.outOfOrderCount} delayed/out-of-order, and ${s.correctionCount} historical correction event(s).`
      : 'All observed candles arrived in sequence with no detected time gaps.';

  const impact = hasGaps
    ? 'Range analytics exclude missing intervals rather than inventing synthetic prices, and mark affected comparisons with a warning.'
    : 'No gap-related distortion was detected in the observed window. Note: 100% interval coverage alone does not verify upstream exchange accuracy.';

  return `
    <div class="apex-story-card">
      <div class="apex-story-head">
        <span class="apex-story-label">Data Quality Summary</span>
        <span style="font-size:11px;font-weight:700;color:${hasGaps ? 'var(--apex-warn)' : 'var(--apex-accent-teal)'};">${esc(statusBadge)}</span>
      </div>
      <p class="apex-story-explain" style="margin-bottom:4px;"><strong>What happened:</strong> ${esc(whatHappened)}</p>
      <p class="apex-story-explain" style="margin-bottom:4px;"><strong>Analysis impact:</strong> ${esc(impact)}</p>
      <p class="apex-story-explain"><strong>Connection status:</strong> ${esc(report.connectionState.toUpperCase())} (${s.observedBarCount} bars observed${s.coverageRatio !== null ? `, ${(s.coverageRatio * 100).toFixed(1)}% coverage` : ''}).</p>
    </div>
  `;
}
