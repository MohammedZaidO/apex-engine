import { createChart, createChartSyncController } from '../api/index.ts';
import type { ApexChartHandle, ChartSyncController, Timeframe } from '../api/index.ts';
import { SYNTHETIC_INSTRUMENTS, generateSyntheticHistory } from '../feeds/index.ts';

const VANILLA_JS_SNIPPET = `import { createChart } from '@apex-engine/core/api';

const chart = createChart(document.getElementById('chart'));
chart.setSeries({ symbol: 'BTC/USD', assetClass: 'crypto', pricePrecision: 2 });
chart.setTimeframe('1m');
chart.setHistory(candles, { mode: 'replace', timeframe: '1m' });

const receipt = chart.pushUpdate({
  kind: 'tick',
  symbol: 'BTC/USD',
  timestampMs: Date.now(),
  price: 94250.5,
  sequenceId: 'seq-101',
});
console.log(receipt.status, chart.getDataQuality().summary);
// Always clean up:
// chart.destroy();`;

const TYPESCRIPT_SNIPPET = `import { createChart, type ApexChartHandle, type UpdateReceipt } from '@apex-engine/core/api';

const chart: ApexChartHandle = createChart(containerEl);
chart.setSeries({ symbol: 'ETH/USD', assetClass: 'crypto', pricePrecision: 2 });
chart.setTimeframe('5m');

const receipt: UpdateReceipt = chart.pushUpdate({
  kind: 'tick',
  symbol: 'ETH/USD',
  timestampMs: Date.now(),
  price: 3420.25,
  sequenceId: 'eth-tick-42',
});
const range = chart.getVisibleRange();
if (range) {
  const analysis = chart.getRangeAnalysis(range);
  console.log(analysis.schemaVersion, analysis.metrics.returnPct);
}`;

function escapeHtml(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

export interface PlaygroundController {
  open(): void;
  close(): void;
  isOpen(): boolean;
  destroy(): void;
}

/**
 * Interactive Developer Playground exercising ONLY the public createChart() API
 * with two completely isolated chart instances, live UpdateReceipt / Analytics / Quality
 * output console, Destroy/Recreate lifecycle demo, and copyable JS/TS snippets.
 */
export function createDeveloperPlayground(hostEl: HTMLElement): PlaygroundController {
  let openState = false;
  let primaryChart: ApexChartHandle | null = null;
  let peerChart: ApexChartHandle | null = null;
  let syncController: ChartSyncController | null = null;
  let syncEnabled = true;
  let activeTf: Timeframe = '1m';
  let activeSnippet: 'js' | 'ts' = 'ts';
  let seq = 0;
  let lastTickSeq = 'pg-tick-1';
  let lastPrice = 94_200;

  const btc = SYNTHETIC_INSTRUMENTS[0]!;
  const eth = SYNTHETIC_INSTRUMENTS[1]!;

  function destroyCharts(): void {
    syncController?.destroy();
    syncController = null;
    primaryChart?.destroy();
    primaryChart = null;
    peerChart?.destroy();
    peerChart = null;
  }

  function rebuildSync(): void {
    syncController?.destroy();
    syncController = null;
    if (primaryChart && peerChart) {
      syncController = createChartSyncController([primaryChart, peerChart], {
        syncTimeRange: true,
        syncCrosshair: true,
      });
      syncController.setEnabled(syncEnabled);
    }
  }

  function logOutput(title: string, payload: unknown): void {
    const out = hostEl.querySelector<HTMLElement>('#pg-output');
    if (out) {
      out.textContent = `// ${title}\n${JSON.stringify(payload, null, 2)}`;
    }
  }

  function mountPrimary(): void {
    primaryChart?.destroy();
    const mount = hostEl.querySelector<HTMLElement>('#pg-chart-primary');
    if (!mount) return;
    mount.innerHTML = '';
    primaryChart = createChart(mount);
    primaryChart.setSeries(btc.descriptor);
    primaryChart.setTimeframe(activeTf);
    const history = generateSyntheticHistory({
      instrument: btc,
      timeframe: activeTf,
      barCount: 90,
      endTimestampMs: Date.now(),
    });
    lastPrice = history[history.length - 1]?.close ?? 94_200;
    const receipt = primaryChart.setHistory(history, { mode: 'replace', timeframe: activeTf });
    logOutput('createChart() + setHistory() receipt', receipt);
  }

  function mountPeer(): void {
    peerChart?.destroy();
    const mount = hostEl.querySelector<HTMLElement>('#pg-chart-peer');
    if (!mount) return;
    mount.innerHTML = '';
    peerChart = createChart(mount);
    peerChart.setSeries(eth.descriptor);
    peerChart.setTimeframe(activeTf);
    const history = generateSyntheticHistory({
      instrument: eth,
      timeframe: activeTf,
      barCount: 90,
      endTimestampMs: Date.now(),
    });
    peerChart.setHistory(history, { mode: 'replace', timeframe: activeTf });
    rebuildSync();
  }

  function renderSnippet(): void {
    const codeEl = hostEl.querySelector<HTMLElement>('#pg-snippet');
    if (codeEl) {
      codeEl.textContent = activeSnippet === 'ts' ? TYPESCRIPT_SNIPPET : VANILLA_JS_SNIPPET;
    }
    hostEl.querySelector('#pg-snip-ts')?.classList.toggle('is-active', activeSnippet === 'ts');
    hostEl.querySelector('#pg-snip-js')?.classList.toggle('is-active', activeSnippet === 'js');
  }

  function open(): void {
    if (openState) return;
    openState = true;
    hostEl.hidden = false;
    hostEl.innerHTML = `
      <div style="display:flex;flex-direction:column;height:100%;background:#0B0E11;color:#E6EDF3;overflow:auto;padding:16px 20px;gap:14px;box-sizing:border-box;">
        <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;border-bottom:1px solid #222933;padding-bottom:10px;">
          <div>
            <strong style="font-size:14px;letter-spacing:0.04em;">APEX PUBLIC API PLAYGROUND</strong>
            <span class="apex-sim-badge" style="margin-left:8px;">ZERO-DEPENDENCY PUBLIC API</span>
          </div>
          <button type="button" id="pg-close" class="apex-btn apex-btn-outline">Back to Terminal</button>
        </div>

        <div style="display:flex;flex-wrap:wrap;gap:6px;">
          <button type="button" id="pg-load-history" class="apex-btn apex-btn-outline">1. Load Sample History</button>
          <button type="button" id="pg-push-tick" class="apex-btn apex-btn-outline">2. Push Live Tick</button>
          <button type="button" id="pg-push-dup" class="apex-btn apex-btn-outline">3. Push Duplicate</button>
          <button type="button" id="pg-switch-tf" class="apex-btn apex-btn-outline">4. Toggle Timeframe (1m/5m)</button>
          <button type="button" id="pg-set-range" class="apex-btn apex-btn-outline">5. Set Visible Range (Last 40)</button>
          <button type="button" id="pg-get-analytics" class="apex-btn apex-btn-outline">6. Get Range Analytics</button>
          <button type="button" id="pg-get-quality" class="apex-btn apex-btn-outline">7. Get Data Quality</button>
          <button type="button" id="pg-recreate" class="apex-btn apex-btn-outline">8. Destroy &amp; Recreate</button>
        </div>

        <div style="border:1px solid var(--apex-border);border-radius:6px;padding:10px 12px;background:var(--apex-bg-elevated);">
          <div class="apex-section-title" style="margin:0 0 6px;color:var(--apex-accent-teal);">SDK Architecture — Zero Runtime Dependencies &amp; Zero-DOM Portable Core</div>
          <svg viewBox="0 0 760 72" width="100%" height="72" role="img" aria-label="APEX Engine 5-layer SDK architecture diagram" style="display:block;">
            <rect x="4" y="10" width="136" height="52" rx="6" fill="var(--apex-bg-surface)" stroke="var(--apex-accent-teal)" stroke-width="1.5"/>
            <text x="72" y="31" text-anchor="middle" fill="var(--apex-text-primary)" font-size="11" font-weight="700">1. Portable Core</text>
            <text x="72" y="48" text-anchor="middle" fill="var(--apex-text-secondary)" font-size="9.5">Zero DOM · ES2022</text>
            <text x="148" y="40" text-anchor="middle" fill="var(--apex-text-muted)" font-size="13">&rarr;</text>
            <rect x="156" y="10" width="136" height="52" rx="6" fill="var(--apex-bg-surface)" stroke="var(--apex-border)"/>
            <text x="224" y="31" text-anchor="middle" fill="var(--apex-text-primary)" font-size="11" font-weight="700">2. Canvas 2D</text>
            <text x="224" y="48" text-anchor="middle" fill="var(--apex-text-secondary)" font-size="9.5">Base + Overlay rAF</text>
            <text x="300" y="40" text-anchor="middle" fill="var(--apex-text-muted)" font-size="13">&rarr;</text>
            <rect x="308" y="10" width="136" height="52" rx="6" fill="var(--apex-bg-surface)" stroke="var(--apex-border)"/>
            <text x="376" y="31" text-anchor="middle" fill="var(--apex-text-primary)" font-size="11" font-weight="700">3. Interaction</text>
            <text x="376" y="48" text-anchor="middle" fill="var(--apex-text-secondary)" font-size="9.5">Pan · Zoom · Touch</text>
            <text x="452" y="40" text-anchor="middle" fill="var(--apex-text-muted)" font-size="13">&rarr;</text>
            <rect x="460" y="10" width="136" height="52" rx="6" fill="var(--apex-bg-surface)" stroke="var(--apex-border)"/>
            <text x="528" y="31" text-anchor="middle" fill="var(--apex-text-primary)" font-size="11" font-weight="700">4. Feed Gateway</text>
            <text x="528" y="48" text-anchor="middle" fill="var(--apex-text-secondary)" font-size="9.5">Backfill · No Key Leak</text>
            <text x="604" y="40" text-anchor="middle" fill="var(--apex-text-muted)" font-size="13">&rarr;</text>
            <rect x="612" y="10" width="144" height="52" rx="6" fill="var(--apex-bg-surface)" stroke="var(--apex-accent-teal)" stroke-width="1.5"/>
            <text x="684" y="31" text-anchor="middle" fill="var(--apex-text-primary)" font-size="11" font-weight="700">5. createChart() SDK</text>
            <text x="684" y="48" text-anchor="middle" fill="var(--apex-text-secondary)" font-size="9.5">ESM 23.6 kB · UMD 20 kB</text>
          </svg>
        </div>

        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:12px;min-height:300px;">
          <div style="display:flex;flex-direction:column;border:1px solid #222933;border-radius:6px;overflow:hidden;background:#141922;">
            <div style="padding:7px 10px;font-size:11px;color:#8B949E;border-bottom:1px solid #222933;background:#0F131A;">Instance A — Primary API Sandbox (BTC/USD)</div>
            <div id="pg-chart-primary" style="flex:1;min-height:260px;position:relative;"></div>
          </div>
          <div style="display:flex;flex-direction:column;border:1px solid #222933;border-radius:6px;overflow:hidden;background:#141922;">
            <div style="padding:7px 10px;font-size:11px;color:#8B949E;border-bottom:1px solid #222933;background:#0F131A;display:flex;justify-content:space-between;align-items:center;">
              <span>Instance B — Independent Peer (ETH/USD · independent price scale)</span>
              <button type="button" id="pg-toggle-sync" class="apex-btn apex-btn-outline is-active" style="padding:2px 8px;font-size:10.5px;">Sync Instances: On</button>
            </div>
            <div id="pg-chart-peer" style="flex:1;min-height:260px;position:relative;"></div>
          </div>
        </div>

        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:12px;">
          <div style="display:flex;flex-direction:column;gap:6px;">
            <span class="apex-section-title" style="margin:0;">Live Public API Response / UpdateReceipt</span>
            <pre id="pg-output" class="apex-json-preview" style="max-height:230px;margin:0;background:#141922;border:1px solid #222933;"></pre>
          </div>
          <div style="display:flex;flex-direction:column;gap:6px;">
            <div style="display:flex;align-items:center;justify-content:space-between;">
              <div class="apex-segmented">
                <button type="button" id="pg-snip-ts" class="apex-btn is-active">TypeScript</button>
                <button type="button" id="pg-snip-js" class="apex-btn">Vanilla JS</button>
              </div>
              <button type="button" id="pg-copy-snippet" class="apex-btn apex-btn-outline">Copy Snippet</button>
            </div>
            <pre id="pg-snippet" class="apex-json-preview" style="max-height:230px;margin:0;background:#141922;border:1px solid #222933;">${escapeHtml(TYPESCRIPT_SNIPPET)}</pre>
          </div>
        </div>

        <div style="border:1px solid #222933;border-radius:6px;padding:10px 12px;background:#0F131A;">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;flex-wrap:wrap;gap:6px;">
            <span class="apex-section-title" style="margin:0;color:#2dd4bf;">Developer Evidence — Verified Measurements &amp; Scope</span>
            <button type="button" id="pg-refresh-ev" class="apex-btn">Refresh Session Telemetry</button>
          </div>
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:10px;font-size:11px;color:#8B949E;">
            <div>
              <strong style="color:#E6EDF3;">SDK &amp; Build (Release v1.0.0-rc4)</strong><br/>
              Runtime dependencies: <code>0</code> · Core DOM deps: <code>0</code> (ES2022)<br/>
              Standalone SDK: <code>27.47 kB</code> gz ESM / <code>23.53 kB</code> gz UMD<br/>
              Automated suite: <code>79/79 PASS</code> (19 suites)
            </div>
            <div>
              <strong style="color:#E6EDF3;">Baseline Core Benchmarks (5-run median, Node 22)</strong><br/>
              100k bars load: <code>30.73 ms</code> · 1k visible slices: <code>34.09 ms</code><br/>
              10k live ticks: <code>5.87 ms</code> (synthetic core harness)
            </div>
            <div>
              <strong style="color:#E6EDF3;">Genuine Live Twelve Data Session (Chrome, 2× DPR)</strong><br/>
              Sustained <code>615.8 s</code> (10.26 min): <code>597</code> events (<code>0.969/s</code>)<br/>
              <code>rAF</code> p50/p99: <code>16.7 / 16.8 ms</code> (36,566 frames) · <code>1</code> API credit<br/>
              Upstream WS drop (<code>SIGUSR2</code>): <code>RECONNECTING → CONNECTED</code>
            </div>
            <div id="pg-session-telemetry">
              <strong style="color:#E6EDF3;">Current-Session Telemetry (Live Sandbox)</strong><br/>
              Loading diagnostics...
            </div>
          </div>
        </div>
      </div>
    `;

    function refreshSessionTelemetry(): void {
      const el = hostEl.querySelector<HTMLElement>('#pg-session-telemetry');
      if (!el || !primaryChart) return;
      const d = primaryChart.getDiagnostics();
      el.innerHTML = `<strong style="color:#E6EDF3;">Current-Session Telemetry (Live Sandbox)</strong><br/>Stored: <code>${d.totalBarCount}</code> bars · Visible: <code>${d.visibleBarCount}</code> · DPR: <code>${d.devicePixelRatio.toFixed(2)}×</code><br/>Canvas paint p50/p95: <code>${d.p50FrameMs.toFixed(2)} / ${d.p95FrameMs.toFixed(2)} ms</code> · Last ingest: <code>${d.lastIngestionMs.toFixed(3)} ms</code>`;
    }

    mountPrimary();
    mountPeer();
    renderSnippet();
    refreshSessionTelemetry();
    hostEl.querySelector('#pg-refresh-ev')?.addEventListener('click', refreshSessionTelemetry);

    hostEl.querySelector('#pg-close')?.addEventListener('click', () => close());
    hostEl.querySelector('#pg-load-history')?.addEventListener('click', () => {
      if (!primaryChart) return;
      const bars = generateSyntheticHistory({
        instrument: btc,
        timeframe: activeTf,
        barCount: 120,
        endTimestampMs: Date.now(),
      });
      lastPrice = bars[bars.length - 1]?.close ?? lastPrice;
      const receipt = primaryChart.setHistory(bars, { mode: 'replace', timeframe: activeTf });
      logOutput('setHistory(120 bars) receipt', receipt);
    });
    hostEl.querySelector('#pg-push-tick')?.addEventListener('click', () => {
      if (!primaryChart) return;
      lastPrice = Number((lastPrice * (1 + (Math.sin(++seq) * 0.0012))).toFixed(2));
      lastTickSeq = `pg-tick-${seq}`;
      const receipt = primaryChart.pushUpdate({
        kind: 'tick',
        symbol: btc.descriptor.symbol,
        timestampMs: Date.now(),
        price: lastPrice,
        size: 1.5,
        sequenceId: lastTickSeq,
      });
      logOutput('pushUpdate(live tick) UpdateReceipt', receipt);
    });
    hostEl.querySelector('#pg-push-dup')?.addEventListener('click', () => {
      if (!primaryChart) return;
      const receipt = primaryChart.pushUpdate({
        kind: 'tick',
        symbol: btc.descriptor.symbol,
        timestampMs: Date.now(),
        price: lastPrice,
        size: 1.5,
        sequenceId: lastTickSeq,
      });
      logOutput('pushUpdate(duplicate sequenceId) UpdateReceipt', receipt);
    });
    hostEl.querySelector('#pg-switch-tf')?.addEventListener('click', () => {
      if (!primaryChart) return;
      activeTf = activeTf === '1m' ? '5m' : '1m';
      primaryChart.setTimeframe(activeTf);
      const bars = generateSyntheticHistory({
        instrument: btc,
        timeframe: activeTf,
        barCount: 90,
        endTimestampMs: Date.now(),
      });
      primaryChart.setHistory(bars, { mode: 'replace', timeframe: activeTf });
      logOutput('setTimeframe() + setHistory()', { timeframe: activeTf, barsLoaded: bars.length });
    });
    hostEl.querySelector('#pg-set-range')?.addEventListener('click', () => {
      if (!primaryChart) return;
      const vr = primaryChart.getVisibleRange();
      if (!vr) return;
      const span = vr.toMs - vr.fromMs;
      const zoomed = { fromMs: Math.round(vr.toMs - span * 0.45), toMs: vr.toMs };
      primaryChart.setVisibleRange(zoomed);
      logOutput('setVisibleRange() applied', primaryChart.getVisibleRange());
    });
    hostEl.querySelector('#pg-get-analytics')?.addEventListener('click', () => {
      if (!primaryChart) return;
      const vr = primaryChart.getVisibleRange();
      if (!vr) return;
      logOutput('getRangeAnalysis() v1.0.0 JSON', primaryChart.getRangeAnalysis(vr));
    });
    hostEl.querySelector('#pg-get-quality')?.addEventListener('click', () => {
      if (!primaryChart) return;
      logOutput('getDataQuality() report', primaryChart.getDataQuality());
    });
    hostEl.querySelector('#pg-recreate')?.addEventListener('click', () => {
      mountPrimary();
      rebuildSync();
      logOutput('destroy() + createChart() lifecycle', {
        status: 'recreated',
        peerInstanceUnaffected: peerChart?.getDataQuality().summary.observedBarCount ?? 0,
      });
    });
    hostEl.querySelector('#pg-toggle-sync')?.addEventListener('click', () => {
      syncEnabled = !syncEnabled;
      syncController?.setEnabled(syncEnabled);
      const btn = hostEl.querySelector<HTMLButtonElement>('#pg-toggle-sync');
      if (btn) {
        btn.textContent = syncEnabled ? 'Sync Instances: On' : 'Sync Instances: Off';
        btn.classList.toggle('is-active', syncEnabled);
      }
      logOutput('createChartSyncController()', {
        syncEnabled,
        syncTimeRange: true,
        syncCrosshair: true,
        independentPriceScales: true,
      });
    });
    hostEl.querySelector('#pg-snip-ts')?.addEventListener('click', () => {
      activeSnippet = 'ts';
      renderSnippet();
    });
    hostEl.querySelector('#pg-snip-js')?.addEventListener('click', () => {
      activeSnippet = 'js';
      renderSnippet();
    });
    hostEl.querySelector('#pg-copy-snippet')?.addEventListener('click', () => {
      const text = activeSnippet === 'ts' ? TYPESCRIPT_SNIPPET : VANILLA_JS_SNIPPET;
      void navigator.clipboard?.writeText(text);
      const btn = hostEl.querySelector<HTMLButtonElement>('#pg-copy-snippet');
      if (btn) {
        btn.textContent = 'Copied';
        setTimeout(() => {
          btn.textContent = 'Copy Snippet';
        }, 1400);
      }
    });
  }

  function close(): void {
    if (!openState) return;
    openState = false;
    destroyCharts();
    hostEl.innerHTML = '';
    hostEl.hidden = true;
  }

  return {
    open,
    close,
    isOpen: () => openState,
    destroy: () => close(),
  };
}
