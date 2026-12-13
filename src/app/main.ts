import './styles.css';
import { createChart } from '../api/index.ts';
import { compareRanges } from '../core/index.ts';
import { createDeveloperPlayground } from './playground.ts';
import {
  renderAgentContextStudio,
  renderBase100ComparisonSvg,
  renderHelpModalContent,
} from './context-studio.ts';
import {
  ANNOTATED_CANDLE_SVG,
  createOnboardingTour,
  renderWelcomeModalHtml,
} from './onboarding-tour.ts';
import type { UserPersona } from './onboarding-tour.ts';
import {
  renderDataQualityStory,
  renderRangeStorytelling,
  renderUnderstandCandleCard,
} from './storytelling.ts';
import {
  buildLocalCatalog,
  getRecentSymbols,
  recordRecentSymbol,
  renderMarketDiscoveryModalHtml,
} from './market-discovery.ts';
import type { AssetCategory, MarketCatalogItem } from './market-discovery.ts';
import type {
  ApexChartHandle,
  Candle,
  DataQualityReport,
  FeedConnectionState,
  PriceScaleMode,
  RangeAnalysisResult,
  SeriesRenderMode,
  Timeframe,
} from '../api/index.ts';
import {
  MarketFeedManager,
  MarketReplayController,
  SYNTHETIC_INSTRUMENTS,
  SyntheticFaultAdapter,
  TWELVE_DATA_SUPPORTED_TIMEFRAMES,
  TwelveDataAdapter,
  generateSyntheticHistory,
} from '../feeds/index.ts';
import type { ReplaySpeed, SyntheticInstrument } from '../feeds/index.ts';

const TIMEFRAMES: readonly Timeframe[] = ['1s', '1m', '5m', '15m', '1h'];

function formatUtcTime(ms: number | null): string {
  if (ms === null) return '—';
  return new Date(ms).toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
}

function fmtNum(val: number | null, digits = 2, suffix = ''): string {
  if (val === null || !Number.isFinite(val)) return '—';
  return `${val.toFixed(digits)}${suffix}`;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

function mountTerminal(root: HTMLElement): void {
  root.innerHTML = `
    <div class="apex-shell">
      <header class="apex-topbar">
        <div class="apex-topbar-group">
          <div class="apex-brand">
            <span class="apex-brand-dot" aria-hidden="true"></span>
            <span>APEX</span>
          </div>
          <button type="button" id="apex-market-trigger" class="apex-instrument-btn" aria-label="Search market instrument" title="Search & switch market instrument">
            <span id="apex-instrument-label">BTC/USD</span>
            <span style="font-size:10px;opacity:0.7;">&#9662;</span>
          </button>
          <select id="apex-symbol" class="apex-select" aria-label="Select instrument" hidden></select>
          <div class="apex-price-readout">
            <span id="apex-live-price" class="apex-price-value">—</span>
            <span id="apex-live-delta" class="apex-price-delta">—</span>
          </div>
          <span id="apex-mode-badge" class="apex-sim-badge" title="Explicit feed mode indicator">
            SIMULATED STREAM
          </span>
          <button type="button" id="apex-feed-mode-btn" class="apex-btn apex-btn-outline apex-pro-only" title="Explicitly switch between local Twelve Data live gateway and simulated stream">
            Connect Live
          </button>
        </div>

        <div class="apex-topbar-group">
          <div id="apex-tf-group" class="apex-segmented" role="group" aria-label="Timeframe"></div>
          <div id="apex-mode-group" class="apex-segmented" role="group" aria-label="Chart type">
            <button type="button" class="apex-btn is-active" data-mode="candlestick">Candles</button>
            <button type="button" class="apex-btn" data-mode="line">Line</button>
          </div>
          <div id="apex-scale-group" class="apex-segmented apex-pro-only" role="group" aria-label="Price scale">
            <button type="button" class="apex-btn is-active" data-scale="linear">Lin</button>
            <button type="button" class="apex-btn" data-scale="logarithmic">Log</button>
            <button type="button" class="apex-btn" data-scale="percentage">%</button>
          </div>
        </div>

        <div class="apex-topbar-group">
          <div id="apex-persona-toggle" class="apex-segmented" role="group" aria-label="Interface complexity">
            <button type="button" id="exp-simple" class="apex-btn">Simple</button>
            <button type="button" id="exp-pro" class="apex-btn is-active">Pro</button>
          </div>
          <div id="apex-exp-group" class="apex-segmented apex-pro-only" role="group" aria-label="Workspace mode">
            <button type="button" id="exp-explore" class="apex-btn is-active">Explore</button>
            <button type="button" id="exp-replay" class="apex-btn">Replay</button>
            <button type="button" id="apex-open-playground" class="apex-btn">API Lab</button>
          </div>
          <button type="button" id="apex-toggle-lens" class="apex-btn apex-btn-outline is-active" title="Inspect Data Quality & Understand This Candle (I)">
            Data Quality
          </button>
          <button type="button" id="apex-toggle-range" class="apex-btn apex-btn-outline" title="Analyze or Compare a Time Period (R or Shift+Drag)">
            Analyze
          </button>
          <button type="button" id="apex-indicators-btn" class="apex-btn apex-btn-outline apex-pro-only" title="Toggle native SMA / EMA moving average overlays">
            Indicators
          </button>
          <button type="button" id="apex-auto-scale" class="apex-btn apex-btn-outline" title="Reset Chart View">
            Reset
          </button>
          <button type="button" id="apex-theme-btn" class="apex-btn apex-btn-outline" title="Switch Light / Dark theme" aria-label="Switch theme">
            Light
          </button>
          <button type="button" id="apex-help-btn" class="apex-btn apex-btn-outline" title="Welcome, Guided Tour & Shortcuts (?)" aria-label="Help">
            ?
          </button>
        </div>
      </header>

      <div id="apex-onboarding-bar" style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px 8px;padding:4px 10px;background:var(--apex-bg-elevated);border-bottom:1px solid var(--apex-border);font-size:11.5px;color:var(--apex-text-secondary);" hidden>
        <span><strong style="color:var(--apex-accent-teal);">APEX</strong> · Drag to move · Scroll to zoom · Click any candle to understand it · <strong>Shift+Drag</strong> to analyze a period</span>
        <span style="display:inline-flex;gap:6px;flex-shrink:0;">
          <button type="button" id="apex-onboard-tour" class="apex-btn apex-btn-outline">Take 1-Min Tour</button>
          <button type="button" id="apex-onboard-guide" class="apex-btn">Welcome</button>
          <button type="button" id="apex-onboard-reset" class="apex-btn">Reset View</button>
          <button type="button" id="apex-onboard-dismiss" class="apex-btn">Dismiss</button>
        </span>
      </div>

      <div id="apex-welcome-modal" class="apex-modal-backdrop" hidden></div>
      <div id="apex-market-modal" class="apex-modal-backdrop" hidden></div>
      <div id="apex-indicators-popover" style="position:fixed;top:48px;right:84px;width:min(330px,calc(100vw - 24px));z-index:60;background:var(--apex-bg-surface);border:1px solid var(--apex-accent-teal);border-radius:8px;padding:12px;box-shadow:var(--apex-shadow);" hidden></div>
      <div id="apex-help-popover" style="position:fixed;top:48px;right:12px;width:min(360px,calc(100vw - 24px));z-index:60;background:var(--apex-bg-surface);border:1px solid var(--apex-accent-teal);border-radius:8px;padding:12px;box-shadow:var(--apex-shadow);" hidden></div>

      <div id="apex-playground-host" style="position:fixed;inset:0;z-index:50;" hidden></div>

      <div class="apex-workspace">
        <main class="apex-chart-stage">
          <div id="apex-ohlc-strip" class="apex-ohlc-strip" aria-live="off">
            <span>O<strong id="ohlc-o">—</strong></span>
            <span>H<strong id="ohlc-h">—</strong></span>
            <span>L<strong id="ohlc-l">—</strong></span>
            <span>C<strong id="ohlc-c">—</strong></span>
            <span>V<strong id="ohlc-v">—</strong></span>
          </div>
          <div id="apex-chart-mount" class="apex-chart-mount"></div>
          <button type="button" id="apex-return-live" class="apex-return-live" hidden>
            Return to Live &rarr;
          </button>
        </main>

        <aside id="apex-inspector" class="apex-inspector" aria-label="Contextual analytical inspector" hidden>
          <div class="apex-inspector-tabs">
            <div class="apex-segmented">
              <button type="button" id="tab-range" class="apex-btn is-active">Range</button>
              <button type="button" id="tab-integrity" class="apex-btn">Integrity</button>
              <button type="button" id="tab-context" class="apex-btn">Context</button>
              <button type="button" id="tab-diagnostics" class="apex-btn">Diag</button>
            </div>
            <button type="button" id="apex-close-inspector" class="apex-btn" aria-label="Close inspector">&times;</button>
          </div>
          <div id="apex-inspector-body" class="apex-inspector-body"></div>
        </aside>
      </div>

      <footer class="apex-statusbar">
        <div class="apex-status-group">
          <span><span id="status-dot" class="apex-status-dot"></span><span id="status-conn">DISCONNECTED</span></span>
          <span id="status-coverage">COV: —</span>
          <span id="status-anomalies">DUP 0 · OOO 0 · CORR 0</span>
        </div>
        <span class="apex-shortcuts-hint">Drag: Pan &middot; Wheel: Zoom &middot; Shift+Drag: Range &middot; I: Integrity &middot; R: Range &middot; End: Live</span>
      </footer>
    </div>
  `;

  const symbolSelect = root.querySelector<HTMLSelectElement>('#apex-symbol')!;
  const modeBadgeEl = root.querySelector<HTMLElement>('#apex-mode-badge')!;
  const feedModeBtn = root.querySelector<HTMLButtonElement>('#apex-feed-mode-btn')!;
  const livePriceEl = root.querySelector<HTMLElement>('#apex-live-price')!;
  const liveDeltaEl = root.querySelector<HTMLElement>('#apex-live-delta')!;
  const tfGroup = root.querySelector<HTMLElement>('#apex-tf-group')!;
  const modeGroup = root.querySelector<HTMLElement>('#apex-mode-group')!;
  const scaleGroup = root.querySelector<HTMLElement>('#apex-scale-group')!;
  const lensBtn = root.querySelector<HTMLButtonElement>('#apex-toggle-lens')!;
  const rangeBtn = root.querySelector<HTMLButtonElement>('#apex-toggle-range')!;
  const autoScaleBtn = root.querySelector<HTMLButtonElement>('#apex-auto-scale')!;
  const chartMount = root.querySelector<HTMLElement>('#apex-chart-mount')!;
  const returnLiveBtn = root.querySelector<HTMLButtonElement>('#apex-return-live')!;
  const inspectorEl = root.querySelector<HTMLElement>('#apex-inspector')!;
  const inspectorBody = root.querySelector<HTMLElement>('#apex-inspector-body')!;
  const tabRangeBtn = root.querySelector<HTMLButtonElement>('#tab-range')!;
  const tabIntegrityBtn = root.querySelector<HTMLButtonElement>('#tab-integrity')!;
  const tabContextBtn = root.querySelector<HTMLButtonElement>('#tab-context')!;
  const tabDiagBtn = root.querySelector<HTMLButtonElement>('#tab-diagnostics')!;
  const closeInspectorBtn = root.querySelector<HTMLButtonElement>('#apex-close-inspector')!;
  const expExploreBtn = root.querySelector<HTMLButtonElement>('#exp-explore')!;
  const expReplayBtn = root.querySelector<HTMLButtonElement>('#exp-replay')!;
  const helpBtn = root.querySelector<HTMLButtonElement>('#apex-help-btn')!;
  const helpPopover = root.querySelector<HTMLElement>('#apex-help-popover')!;
  const onboardingBar = root.querySelector<HTMLElement>('#apex-onboarding-bar')!;

  const ohlcO = root.querySelector<HTMLElement>('#ohlc-o')!;
  const ohlcH = root.querySelector<HTMLElement>('#ohlc-h')!;
  const ohlcL = root.querySelector<HTMLElement>('#ohlc-l')!;
  const ohlcC = root.querySelector<HTMLElement>('#ohlc-c')!;
  const ohlcV = root.querySelector<HTMLElement>('#ohlc-v')!;

  const statusDot = root.querySelector<HTMLElement>('#status-dot')!;
  const statusConn = root.querySelector<HTMLElement>('#status-conn')!;
  const statusCoverage = root.querySelector<HTMLElement>('#status-coverage')!;
  const statusAnomalies = root.querySelector<HTMLElement>('#status-anomalies')!;

  let activeInstrument: SyntheticInstrument = SYNTHETIC_INSTRUMENTS[0]!;
  let activeTimeframe: Timeframe = '1m';
  let lensEnabled = true;
  let rangeModeEnabled = false;
  let activeTab: 'range' | 'integrity' | 'context' | 'diagnostics' = 'range';
  let selectedEventId: string | null = null;
  let focusedCandleTs: number | null = null;
  let latestHoveredCandleTs: number | null = null;
  let latestAnalysis: RangeAnalysisResult | null = null;
  let pinnedRangeA: RangeAnalysisResult | null = null;
  let showJsonPreview = false;
  let referenceOpen = activeInstrument.basePrice;

  for (const inst of SYNTHETIC_INSTRUMENTS) {
    const opt = document.createElement('option');
    opt.value = inst.descriptor.id;
    opt.textContent = `${inst.descriptor.symbol} (${inst.descriptor.assetClass ?? 'sim'})`;
    symbolSelect.appendChild(opt);
  }

  for (const tf of TIMEFRAMES) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `apex-btn${tf === activeTimeframe ? ' is-active' : ''}`;
    btn.dataset['tf'] = tf;
    btn.textContent = tf;
    tfGroup.appendChild(btn);
  }

  const chart: ApexChartHandle = createChart(chartMount, {
    timeframe: activeTimeframe,
    renderMode: 'candlestick',
  });

  let feedMode: 'simulated' | 'live' = 'simulated';
  const faultAdapter = new SyntheticFaultAdapter(1_000);
  const feedManager = new MarketFeedManager(chart, faultAdapter, {
    staleThresholdMs: 4_500,
    baseReconnectDelayMs: 1_200,
    maxReconnectDelayMs: 10_000,
    historyLimit: 240,
  });
  const twelveDataAdapter = new TwelveDataAdapter({
    onMetadataChange: () => {
      syncModeBadge();
      if (!inspectorEl.hidden && activeTab === 'integrity') {
        renderIntegrityTab();
      }
    },
  });
  const liveFeedManager = new MarketFeedManager(chart, twelveDataAdapter, {
    staleThresholdMs: 20_000,
    baseReconnectDelayMs: 1_500,
    maxReconnectDelayMs: 15_000,
    minHistoryRequestIntervalMs: 1_500,
    historyLimit: 180,
  });
  const replayController = new MarketReplayController(chart, 500);

  let annotationsVisible = true;
  const indicatorsBtn = root.querySelector<HTMLButtonElement>('#apex-indicators-btn')!;
  const indicatorsPopover = root.querySelector<HTMLElement>('#apex-indicators-popover')!;

  const INDICATOR_PRESETS = [
    { id: 'sma-20', type: 'sma' as const, period: 20, color: '#F59E0B', label: 'SMA(20)', desc: '20-bar Simple Moving Average — equal-weight mean of recent closes.' },
    { id: 'sma-50', type: 'sma' as const, period: 50, color: '#A78BFA', label: 'SMA(50)', desc: '50-bar Simple Moving Average — broader trend baseline.' },
    { id: 'ema-12', type: 'ema' as const, period: 12, color: '#38BDF8', label: 'EMA(12)', desc: '12-bar Exponential Moving Average — reacts faster to recent closes.' },
    { id: 'ema-26', type: 'ema' as const, period: 26, color: '#F472B6', label: 'EMA(26)', desc: '26-bar Exponential Moving Average — smoother exponential baseline.' },
  ];

  function renderIndicatorsPopover(): void {
    const activeIds = new Set(chart.getIndicators().map((i) => i.id));
    indicatorsBtn.classList.toggle('is-active', activeIds.size > 0);
    indicatorsBtn.textContent = activeIds.size > 0 ? `Indicators (${activeIds.size})` : 'Indicators';
    indicatorsPopover.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
        <strong style="font-size:12.5px;color:var(--apex-text-primary);">Moving Average Overlays</strong>
        <button type="button" id="apex-ind-close" class="apex-btn">&times;</button>
      </div>
      <p style="font-size:11px;color:var(--apex-text-secondary);margin:0 0 8px;">
        Pure zero-DOM descriptive overlays (no buy/sell signals). Warm-up bars remain empty until enough history exists.
      </p>
      <div style="display:flex;flex-direction:column;gap:6px;margin-bottom:10px;">
        ${INDICATOR_PRESETS.map(
          (p) => `
          <label style="display:flex;align-items:flex-start;gap:8px;padding:6px 8px;border:1px solid var(--apex-border);border-radius:6px;cursor:pointer;background:var(--apex-bg-elevated);">
            <input type="checkbox" data-ind-preset="${p.id}" ${activeIds.has(p.id) ? 'checked' : ''} style="margin-top:2px;accent-color:${p.color};" />
            <span style="flex:1;">
              <span style="display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:600;color:var(--apex-text-primary);">
                <span style="width:10px;height:3px;border-radius:2px;background:${p.color};display:inline-block;"></span>
                ${p.label}
              </span>
              <span style="display:block;font-size:10.5px;color:var(--apex-text-secondary);margin-top:2px;">${p.desc}</span>
            </span>
          </label>`,
        ).join('')}
      </div>
      <div style="display:flex;gap:6px;align-items:center;border-top:1px solid var(--apex-border);padding-top:8px;">
        <select id="apex-ind-custom-type" class="apex-select" style="width:72px;">
          <option value="sma">SMA</option>
          <option value="ema">EMA</option>
        </select>
        <input id="apex-ind-custom-period" type="number" min="2" max="200" value="10" style="width:66px;padding:4px 6px;border-radius:4px;border:1px solid var(--apex-border);background:var(--apex-bg-elevated);color:var(--apex-text-primary);font-size:12px;" />
        <button type="button" id="apex-ind-add-custom" class="apex-btn apex-btn-outline">Add</button>
        <button type="button" id="apex-ind-clear" class="apex-btn" style="margin-left:auto;">Clear</button>
      </div>
    `;

    indicatorsPopover.querySelector('#apex-ind-close')?.addEventListener('click', () => {
      indicatorsPopover.hidden = true;
    });
    indicatorsPopover.querySelectorAll<HTMLInputElement>('input[data-ind-preset]').forEach((cb) => {
      cb.addEventListener('change', () => {
        const preset = INDICATOR_PRESETS.find((p) => p.id === cb.dataset['indPreset']);
        if (!preset) return;
        if (cb.checked) {
          chart.addIndicator({
            id: preset.id,
            type: preset.type,
            period: preset.period,
            color: preset.color,
            label: preset.label,
          });
        } else {
          chart.removeIndicator(preset.id);
        }
        renderIndicatorsPopover();
      });
    });
    indicatorsPopover.querySelector('#apex-ind-add-custom')?.addEventListener('click', () => {
      const t = (indicatorsPopover.querySelector<HTMLSelectElement>('#apex-ind-custom-type')?.value ?? 'sma') as 'sma' | 'ema';
      const p = Math.max(2, Math.min(200, Math.round(Number(indicatorsPopover.querySelector<HTMLInputElement>('#apex-ind-custom-period')?.value ?? 10))));
      if (!Number.isFinite(p)) return;
      chart.addIndicator({
        id: `${t}-${p}`,
        type: t,
        period: p,
        color: t === 'sma' ? '#F59E0B' : '#38BDF8',
        label: `${t.toUpperCase()}(${p})`,
      });
      renderIndicatorsPopover();
    });
    indicatorsPopover.querySelector('#apex-ind-clear')?.addEventListener('click', () => {
      chart.clearIndicators();
      renderIndicatorsPopover();
    });
  }

  indicatorsBtn.addEventListener('click', () => {
    const nextHidden = !indicatorsPopover.hidden;
    indicatorsPopover.hidden = nextHidden;
    if (!nextHidden) {
      helpPopover.hidden = true;
      renderIndicatorsPopover();
    }
  });

  function syncModeBadge(): void {
    const rs = replayController.getState();
    if (feedMode === 'live') {
      const ex = twelveDataAdapter.getMetadata().exchange;
      modeBadgeEl.textContent = ex ? `LIVE — TWELVE DATA · ${ex}` : 'LIVE — TWELVE DATA';
      modeBadgeEl.style.color = '#10B981';
      modeBadgeEl.style.borderColor = 'rgba(16, 185, 129, 0.45)';
      modeBadgeEl.style.background = 'rgba(16, 185, 129, 0.12)';
      feedModeBtn.textContent = 'Switch to Sim';
    } else if (rs.active) {
      modeBadgeEl.textContent = 'SIMULATED REPLAY';
      modeBadgeEl.style.color = '';
      modeBadgeEl.style.borderColor = '';
      modeBadgeEl.style.background = '';
      feedModeBtn.textContent = 'Connect Live';
    } else {
      modeBadgeEl.textContent = 'SIMULATED STREAM';
      modeBadgeEl.style.color = '';
      modeBadgeEl.style.borderColor = '';
      modeBadgeEl.style.background = '';
      feedModeBtn.textContent = 'Connect Live';
    }
    // Disable unsupported 1s historical timeframe in live mode (never fabricate 1s history from 1m)
    for (const btn of Array.from(tfGroup.querySelectorAll<HTMLButtonElement>('button[data-tf]'))) {
      const tf = btn.dataset['tf'] as Timeframe;
      const unsupportedLive = feedMode === 'live' && !TWELVE_DATA_SUPPORTED_TIMEFRAMES.includes(tf);
      btn.disabled = unsupportedLive;
      btn.style.opacity = unsupportedLive ? '0.35' : '';
    }
  }

  replayController.subscribe(() => {
    syncModeBadge();
    if (!inspectorEl.hidden && activeTab === 'integrity') {
      renderIntegrityTab();
    }
  });

  function updateOhlcStrip(candle: Candle | null): void {
    const p = activeInstrument.descriptor.pricePrecision ?? 2;
    if (!candle) {
      ohlcO.textContent = '—';
      ohlcH.textContent = '—';
      ohlcL.textContent = '—';
      ohlcC.textContent = '—';
      ohlcV.textContent = '—';
      return;
    }
    ohlcO.textContent = candle.open.toFixed(p);
    ohlcH.textContent = candle.high.toFixed(p);
    ohlcL.textContent = candle.low.toFixed(p);
    ohlcC.textContent = candle.close.toFixed(p);
    ohlcV.textContent = candle.volume !== undefined ? Math.round(candle.volume).toLocaleString() : '—';
  }

  function updateLivePrice(price: number): void {
    const p = activeInstrument.descriptor.pricePrecision ?? 2;
    livePriceEl.textContent = price.toFixed(p);
    const delta = price - referenceOpen;
    const pct = referenceOpen !== 0 ? (delta / Math.abs(referenceOpen)) * 100 : 0;
    const sign = delta >= 0 ? '+' : '';
    liveDeltaEl.textContent = `${sign}${delta.toFixed(p)} (${sign}${pct.toFixed(2)}%)`;
    liveDeltaEl.className = `apex-price-delta ${delta >= 0 ? 'is-up' : 'is-down'}`;
  }

  function updateStatusBar(report: DataQualityReport): void {
    const state: FeedConnectionState = report.connectionState;
    statusDot.className = `apex-status-dot is-${state}`;
    statusConn.textContent = state.toUpperCase();
    statusCoverage.textContent =
      report.summary.coverageRatio !== null
        ? `COV: ${(report.summary.coverageRatio * 100).toFixed(1)}%`
        : 'COV: UNKNOWN';
    statusAnomalies.textContent = `DUP ${report.summary.duplicateCount} · OOO ${report.summary.outOfOrderCount} · CORR ${report.summary.correctionCount}`;
  }

  function renderRangeTab(): void {
    if (!latestAnalysis) {
      inspectorBody.innerHTML = `
        <h2 class="apex-section-title">Intelligent Range Inspector</h2>
        <p class="apex-muted-note">
          Hold <strong>Shift + Drag</strong> on the chart (or toggle Range Inspector mode) to select any time window and compute deterministic return, max drawdown, realized volatility, and data coverage.
        </p>
        <div class="apex-actions-row">
          <button type="button" id="apex-analyze-visible" class="apex-btn apex-btn-outline">Analyze Visible Viewport</button>
        </div>
      `;
      inspectorBody.querySelector('#apex-analyze-visible')?.addEventListener('click', () => {
        const vr = chart.getVisibleRange();
        if (vr) {
          chart.setSelectedRange({ fromMs: vr.fromMs, toMs: vr.toMs });
        }
      });
      return;
    }

    const m = latestAnalysis.metrics;
    const p = activeInstrument.descriptor.pricePrecision ?? 2;
    const retClass = m.returnPct !== null ? (m.returnPct >= 0 ? 'is-up' : 'is-down') : '';
    const warningsHtml =
      latestAnalysis.qualityWarnings.length > 0
        ? latestAnalysis.qualityWarnings.map((w) => `<span class="apex-warning-pill">${w}</span>`).join('')
        : '<span class="apex-muted-note">No data-quality warnings in selected window.</span>';

    const comparison = pinnedRangeA ? compareRanges(pinnedRangeA, latestAnalysis) : null;
    const jsonText = JSON.stringify(comparison ?? latestAnalysis, null, 2);

    const comparisonHtml = comparison
      ? (() => {
          const d = comparison.deltas;
          const fmtPp = (v: number | null) =>
            v === null ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(2)} pp`;
          const cmpWarnHtml =
            comparison.compatibilityWarnings.length > 0
              ? comparison.compatibilityWarnings
                  .map((w) => `<span class="apex-warning-pill">${w}</span>`)
                  .join('')
              : '<span class="apex-muted-note">Intervals are duration &amp; coverage compatible.</span>';
          const curveA = pinnedRangeA ? chart.getBase100RangeSeries(pinnedRangeA.requestedRange) : [];
          const curveB = chart.getBase100RangeSeries(latestAnalysis.requestedRange);
          const svgCurve = renderBase100ComparisonSvg(curveA, curveB);
          return `
            <div class="apex-sim-lab" style="border-color: rgba(45, 212, 191, 0.35); background: rgba(45, 212, 191, 0.04);">
              <h3 class="apex-section-title" style="color: var(--apex-accent); margin-bottom: 4px;">Compare B vs Pinned A</h3>
              ${svgCurve}
              <div class="apex-kv-grid">
                <span class="apex-kv-label">Return &Delta; (pp)</span>
                <span class="apex-kv-val ${d.returnDiffPp !== null ? (d.returnDiffPp >= 0 ? 'is-up' : 'is-down') : ''}">${fmtPp(d.returnDiffPp)}</span>
                <span class="apex-kv-label">Return &Delta; (abs)</span>
                <span class="apex-kv-val">${d.returnAbsoluteDiff !== null ? `${d.returnAbsoluteDiff >= 0 ? '+' : ''}${d.returnAbsoluteDiff.toFixed(p)}` : '—'}</span>
                <span class="apex-kv-label">Max DD &Delta; (pp)</span>
                <span class="apex-kv-val">${fmtPp(d.maxDrawdownDiffPp)}</span>
                <span class="apex-kv-label">Vol/Bar &Delta; (pp)</span>
                <span class="apex-kv-val">${d.realizedVolatilityDiffPp !== null ? `${d.realizedVolatilityDiffPp >= 0 ? '+' : ''}${d.realizedVolatilityDiffPp.toFixed(3)} pp` : '—'}</span>
                <span class="apex-kv-label">Normalized (100)</span>
                <span class="apex-kv-val">A ${fmtNum(d.normalizedEndA, 1)} / B ${fmtNum(d.normalizedEndB, 1)}</span>
                <span class="apex-kv-label">Obs (A / B)</span>
                <span class="apex-kv-val">${comparison.rangeA.metrics.observationCount} / ${comparison.rangeB.metrics.observationCount}</span>
              </div>
              <div style="margin-top:6px;">${cmpWarnHtml}</div>
            </div>`;
        })()
      : '';

    const storyHtml = renderRangeStorytelling(latestAnalysis, p);
    inspectorBody.innerHTML = `
      <h2 class="apex-section-title">${escapeHtml(latestAnalysis.symbol)} · ${latestAnalysis.timeframe} Period Analysis</h2>
      ${storyHtml}
      <details style="margin:6px 0 8px;font-size:11px;color:var(--apex-text-secondary);">
        <summary style="cursor:pointer;font-weight:600;color:var(--apex-text-primary);">Detailed numeric metrics (v${latestAnalysis.schemaVersion})</summary>
        <div class="apex-kv-grid" style="margin-top:6px;">
          <span class="apex-kv-label">Return</span>
          <span class="apex-kv-val ${retClass}">${fmtNum(m.returnPct, 2, '%')} (${fmtNum(m.returnAbsolute, p)})</span>
          <span class="apex-kv-label">Max Drawdown</span>
          <span class="apex-kv-val is-down">${fmtNum(m.maxDrawdownPct, 2, '%')}</span>
          <span class="apex-kv-label">DD Peak / Trough</span>
          <span class="apex-kv-val">${formatUtcTime(m.maxDrawdownPeakMs).slice(11, 19)} &rarr; ${formatUtcTime(m.maxDrawdownTroughMs).slice(11, 19)}</span>
          <span class="apex-kv-label">High / Low</span>
          <span class="apex-kv-val">${fmtNum(m.highPrice, p)} / ${fmtNum(m.lowPrice, p)}</span>
          <span class="apex-kv-label">Observations</span>
          <span class="apex-kv-val">${m.observationCount}${m.expectedObservationCount !== null ? ` / ${m.expectedObservationCount}` : ''}</span>
          <span class="apex-kv-label">Total Volume</span>
          <span class="apex-kv-val">${m.totalVolume !== null ? Math.round(m.totalVolume).toLocaleString() : '—'}</span>
        </div>
      </details>
      <p class="apex-muted-note">
        ${formatUtcTime(latestAnalysis.effectiveRange?.fromMs ?? null)} &rarr; ${formatUtcTime(latestAnalysis.effectiveRange?.toMs ?? null)} · Descriptive only — no forecasts or financial advice.
      </p>
      <div>${warningsHtml}</div>
      ${comparisonHtml}
      <div class="apex-actions-row">
        <button type="button" id="apex-toggle-annotations" class="apex-btn apex-btn-outline">${annotationsVisible ? 'Annotations: On' : 'Annotations: Off'}</button>
        <button type="button" id="apex-export-png" class="apex-btn apex-btn-outline" ${feedMode === 'live' ? 'disabled title="PNG export is disabled for licensed live feeds unless authorized"' : 'title="Download composite PNG with annotations &amp; summary footer"'}>Export PNG</button>
        <button type="button" id="apex-pin-a" class="apex-btn apex-btn-outline">${pinnedRangeA ? 'Unpin Range A' : 'Pin as Range A'}</button>
        <button type="button" id="apex-copy-json" class="apex-btn apex-btn-outline">${comparison ? 'Copy Compare JSON' : 'Copy AI-Agent JSON'}</button>
        <button type="button" id="apex-toggle-json" class="apex-btn">${showJsonPreview ? 'Hide JSON' : 'Inspect JSON'}</button>
        <button type="button" id="apex-clear-range" class="apex-btn">Clear</button>
      </div>
      ${showJsonPreview ? `<pre class="apex-json-preview">${escapeHtml(jsonText)}</pre>` : ''}
    `;

    inspectorBody.querySelectorAll<HTMLElement>('[data-highlight-metric]').forEach((el) => {
      const m = el.dataset['highlightMetric'] as 'return' | 'drawdown' | undefined;
      if (!m) return;
      el.addEventListener('mouseenter', () => chart.setHighlightedMetric(m));
      el.addEventListener('mouseleave', () => chart.setHighlightedMetric(null));
    });
    inspectorBody.querySelector('#apex-toggle-annotations')?.addEventListener('click', () => {
      annotationsVisible = !annotationsVisible;
      chart.setRangeAnnotationsVisible(annotationsVisible);
      renderInspector();
    });
    inspectorBody.querySelector('#apex-export-png')?.addEventListener('click', () => {
      if (feedMode === 'live') return;
      const label = replayController.getState().active ? 'SIMULATED REPLAY' : 'SIMULATED STREAM';
      const dataUrl = chart.exportPng({ dataModeLabel: label, isLiveLicensedFeed: false });
      if (!dataUrl) return;
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = `apex-${activeInstrument.descriptor.symbol.replaceAll('/', '-')}-${activeTimeframe}.png`;
      a.click();
    });
    inspectorBody.querySelector('#apex-pin-a')?.addEventListener('click', () => {
      pinnedRangeA = pinnedRangeA ? null : latestAnalysis;
      renderInspector();
    });
    inspectorBody.querySelector('#apex-copy-json')?.addEventListener('click', () => {
      void navigator.clipboard?.writeText(jsonText);
      const copyBtn = inspectorBody.querySelector<HTMLButtonElement>('#apex-copy-json');
      if (copyBtn) {
        copyBtn.textContent = 'Copied JSON';
        setTimeout(() => {
          copyBtn.textContent = comparison ? 'Copy Compare JSON' : 'Copy AI-Agent JSON';
        }, 1500);
      }
    });
    inspectorBody.querySelector('#apex-toggle-json')?.addEventListener('click', () => {
      showJsonPreview = !showJsonPreview;
      renderInspector();
    });
    inspectorBody.querySelector('#apex-clear-range')?.addEventListener('click', () => {
      chart.setSelectedRange(null);
    });
  }

  function renderIntegrityTab(): void {
    const report = chart.getDataQuality();
    const s = report.summary;

    const gapsHtml =
      report.gaps.length > 0
        ? report.gaps
            .map(
              (g, idx) => `
            <li class="apex-event-item is-clickable sev-${g.classification === 'confirmed_missing' ? 'warning' : 'info'}" data-gap-idx="${idx}" title="Click to focus this gap on chart">
              <div class="apex-event-meta">
                <span>${g.classification.toUpperCase()}</span>
                <span>${g.missingBarCount} bars</span>
              </div>
              <div>${formatUtcTime(g.range.fromMs)}</div>
            </li>`,
            )
            .join('')
        : '<li class="apex-muted-note">No bar gaps detected in current series.</li>';

    const recentEvents = [...report.events].reverse().slice(0, 12);
    const activeEvent =
      (selectedEventId ? recentEvents.find((e) => e.id === selectedEventId) : null) ??
      recentEvents[0] ??
      null;

    function describeEventOutcome(ev: (typeof recentEvents)[number]): {
      recovery: string;
      uncertainty: string;
    } {
      switch (ev.kind) {
        case 'duplicate_update':
          return {
            recovery: 'Deduplicated cleanly via sequenceId/payload identity; OHLCV unaffected.',
            uncertainty: 'None for stored candle; upstream feed may still be replaying frames.',
          };
        case 'out_of_order_update':
          return {
            recovery: 'Quarantined against closed bar or merged without overwriting newer close.',
            uncertainty: 'Upstream transport reordering may indicate congested network path.',
          };
        case 'historical_correction':
          return {
            recovery: 'Authoritative revision applied and revision counter incremented.',
            uncertainty: 'Prior analytics snapshots computed before correction should be refreshed.',
          };
        case 'missing_interval':
          return {
            recovery: 'Gap flagged on Canvas; bounded reconnect/backfill reconciliation active.',
            uncertainty: 'Bars inside the missing window remain unconfirmed until authoritative backfill arrives.',
          };
        case 'feed_reconnected':
          return {
            recovery: 'Stream restored and backfill reconciliation triggered.',
            uncertainty: 'Verify gap list for any intervals unavailable from historical endpoint.',
          };
        case 'stale_feed':
          return {
            recovery: 'Watchdog alerted stale stream; reconnect recovery initiated.',
            uncertainty: 'Cannot distinguish silent illiquid market from dropped feed without heartbeat.',
          };
        default:
          return {
            recovery: 'Payload rejected before mutating SeriesStore invariants.',
            uncertainty: 'Upstream schema or symbol routing requires inspection.',
          };
      }
    }

    const eventDetailHtml = activeEvent
      ? (() => {
          const outcome = describeEventOutcome(activeEvent);
          return `
            <div class="apex-sim-lab" style="border-color: rgba(45, 212, 191, 0.35); background: rgba(45, 212, 191, 0.04);">
              <h3 class="apex-section-title" style="color: var(--apex-accent); margin-bottom: 4px;">Selected Event Breakdown</h3>
              <div class="apex-kv-grid">
                <span class="apex-kv-label">What happened</span>
                <span class="apex-kv-val" style="text-align:right;">${escapeHtml(activeEvent.kind.replace(/_/g, ' '))}</span>
                <span class="apex-kv-label">When (UTC)</span>
                <span class="apex-kv-val">${formatUtcTime(activeEvent.detectedAtMs)}</span>
                <span class="apex-kv-label">Affected data</span>
                <span class="apex-kv-val">${activeInstrument.descriptor.symbol} @ ${formatUtcTime(activeEvent.timestampMs).slice(11, 19)}</span>
              </div>
              <div class="apex-muted-note" style="margin-top:6px;"><strong>Recovery:</strong> ${escapeHtml(outcome.recovery)}</div>
              <div class="apex-muted-note" style="margin-top:4px;"><strong>Uncertainty:</strong> ${escapeHtml(outcome.uncertainty)}</div>
            </div>`;
        })()
      : '';

    const eventsHtml =
      recentEvents.length > 0
        ? recentEvents
            .map(
              (ev) => `
            <li class="apex-event-item is-clickable sev-${ev.severity}${activeEvent && ev.id === activeEvent.id ? ' is-active' : ''}" data-ev-id="${escapeHtml(ev.id)}">
              <div class="apex-event-meta">
                <span>${ev.kind.toUpperCase()}</span>
                <span>${formatUtcTime(ev.detectedAtMs).slice(11, 19)}</span>
              </div>
              <div>${escapeHtml(ev.message)}</div>
            </li>`,
            )
            .join('')
        : '<li class="apex-muted-note">No stream anomalies recorded yet. Use the Simulation Lab below to test real engine recovery.</li>';

    const provRecord =
      focusedCandleTs !== null
        ? chart.getCandleProvenance(focusedCandleTs, {
            exchange: feedMode === 'live' ? twelveDataAdapter.getMetadata().exchange : 'Synthetic Local',
            sourceMode: feedMode === 'live' ? 'live_twelve_data' : replayController.getState().active ? 'simulated_replay' : 'simulated_stream',
          })
        : null;
    const microscopeHtml = renderUnderstandCandleCard(
      provRecord,
      activeInstrument.descriptor.pricePrecision ?? 2,
    );
    const qualityStoryHtml = renderDataQualityStory(report);

    inspectorBody.innerHTML = `
      <h2 class="apex-section-title">Data Quality &amp; Candle Inspector</h2>
      ${qualityStoryHtml}
      ${microscopeHtml}
      <details style="margin:6px 0 8px;font-size:11px;color:var(--apex-text-secondary);">
        <summary style="cursor:pointer;font-weight:600;color:var(--apex-text-primary);">Engineering integrity counters</summary>
        <div class="apex-kv-grid" style="margin-top:6px;">
          <span class="apex-kv-label">Feed State</span>
          <span class="apex-kv-val">${report.connectionState.toUpperCase()}</span>
          <span class="apex-kv-label">Observed Bars</span>
          <span class="apex-kv-val">${s.observedBarCount}</span>
          <span class="apex-kv-label">Coverage</span>
          <span class="apex-kv-val">${s.coverageRatio !== null ? `${(s.coverageRatio * 100).toFixed(1)}%` : 'Unknown'}</span>
          <span class="apex-kv-label">Confirmed Missing</span>
          <span class="apex-kv-val ${s.confirmedMissingBarCount > 0 ? 'is-warn' : ''}">${s.confirmedMissingBarCount}</span>
          <span class="apex-kv-label">Unknown Coverage</span>
          <span class="apex-kv-val">${s.unknownCoverageBarCount}</span>
          <span class="apex-kv-label">Dup / OOO / Corr</span>
          <span class="apex-kv-val">${s.duplicateCount} / ${s.outOfOrderCount} / ${s.correctionCount}</span>
        </div>
      </details>

      <div class="apex-sim-lab">
        ${
          feedMode === 'live'
            ? (() => {
                const lm = twelveDataAdapter.getMetadata();
                const ageSec = lm.lastProviderEventMs !== null ? `${Math.max(0, Math.round((Date.now() - lm.lastProviderEventMs) / 1000))}s ago` : '—';
                return `
                  <h3 class="apex-section-title" style="color: #10B981; margin: 0 0 6px 0;">Live Market — Twelve Data</h3>
                  <div class="apex-kv-grid">
                    <span class="apex-kv-label">Exchange</span>
                    <span class="apex-kv-val">${escapeHtml(lm.exchange ?? 'Twelve Data')}</span>
                    <span class="apex-kv-label">Subscribe Ack</span>
                    <span class="apex-kv-val">${lm.lastSubscribeAck.toUpperCase()}</span>
                    <span class="apex-kv-label">Live Events</span>
                    <span class="apex-kv-val">${lm.receivedPriceEvents}</span>
                    <span class="apex-kv-label">Last Event</span>
                    <span class="apex-kv-val">${formatUtcTime(lm.lastProviderEventMs).slice(11, 19)} (${ageSec})</span>
                  </div>
                  <p class="apex-muted-note" style="margin:6px 0 0 0;">Synthetic fault injection is isolated and disabled in genuine live mode. Switch to Simulated Stream to run fault labs.</p>`;
              })()
            : `
              <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:4px;">
                <h3 class="apex-section-title" style="color: var(--apex-warn); margin: 0;">${replayController.getState().active ? 'Deterministic Replay Lab' : 'Fault Simulation Lab'}</h3>
                <button type="button" id="sim-toggle-replay" class="apex-btn">${replayController.getState().active ? 'Exit Replay' : 'Enter Replay'}</button>
              </div>
              ${
                replayController.getState().active
                  ? (() => {
                      const rs = replayController.getState();
                      return `
                        <p class="apex-muted-note" style="margin:0 0 6px 0;">Zero-leakage synthetic replay (${rs.cursor}/${rs.totalBars} bars). Not live market data.</p>
                        <input type="range" id="replay-scrub" min="1" max="${rs.totalBars}" value="${rs.cursor}" style="width:100%;margin-bottom:6px;" />
                        <div class="apex-sim-lab-grid">
                          <button type="button" id="replay-play" class="apex-btn apex-btn-outline">${rs.playing ? 'Pause' : 'Play'}</button>
                          <button type="button" id="replay-step" class="apex-btn apex-btn-outline">Step +1</button>
                          <button type="button" id="replay-restart" class="apex-btn apex-btn-outline">Restart</button>
                          <button type="button" id="replay-speed" class="apex-btn apex-btn-outline">Speed: ${rs.speed}x</button>
                          <button type="button" id="sim-dup" class="apex-btn apex-btn-outline">Dup Fault</button>
                          <button type="button" id="sim-ooo" class="apex-btn apex-btn-outline">Delayed Fault</button>
                          <button type="button" id="sim-gap" class="apex-btn apex-btn-outline">Missing Gap</button>
                          <button type="button" id="sim-disc" class="apex-btn apex-btn-outline">Disconnect</button>
                        </div>`;
                    })()
                  : `
                    <p class="apex-muted-note" style="margin: 0;">Inject real faults into the live engine pipeline to verify reconciliation &amp; recovery:</p>
                    <div class="apex-sim-lab-grid">
                      <button type="button" id="sim-dup" class="apex-btn apex-btn-outline">Inject Duplicate</button>
                      <button type="button" id="sim-ooo" class="apex-btn apex-btn-outline">Inject Out-of-Order</button>
                      <button type="button" id="sim-corr" class="apex-btn apex-btn-outline">Inject Correction</button>
                      <button type="button" id="sim-disc" class="apex-btn apex-btn-outline">Disconnect + Backfill</button>
                      <button type="button" id="sim-stale" class="apex-btn apex-btn-outline" style="grid-column: span 2;">Simulate Stale Stream (5s)</button>
                    </div>`
              }`
        }
      </div>

      <h3 class="apex-section-title" style="margin-top:12px;">Detected Gaps (Click to Inspect)</h3>
      <ul class="apex-event-list">${gapsHtml}</ul>

      ${eventDetailHtml}

      <h3 class="apex-section-title" style="margin-top:12px;">Event Timeline (Click to Inspect)</h3>
      <ul class="apex-event-list">${eventsHtml}</ul>
    `;

    for (const el of Array.from(inspectorBody.querySelectorAll<HTMLElement>('[data-ev-id]'))) {
      el.addEventListener('click', () => {
        selectedEventId = el.dataset['evId'] ?? null;
        renderIntegrityTab();
      });
    }

    // Focus gap on click
    for (const el of Array.from(inspectorBody.querySelectorAll<HTMLElement>('[data-gap-idx]'))) {
      el.addEventListener('click', () => {
        const idx = Number(el.dataset['gapIdx']);
        const gap = report.gaps[idx];
        if (!gap) return;
        const pad = Math.max(60_000 * 15, (gap.range.toMs - gap.range.fromMs) * 6);
        chart.setVisibleRange({
          fromMs: Math.max(0, gap.range.fromMs - pad),
          toMs: gap.range.toMs + pad,
        });
      });
    }

    inspectorBody.querySelector('#apex-copy-provenance')?.addEventListener('click', (ev) => {
      if (!provRecord) return;
      const btn = ev.currentTarget as HTMLButtonElement;
      void navigator.clipboard?.writeText(JSON.stringify(provRecord, null, 2));
      btn.textContent = 'Copied!';
      setTimeout(() => (btn.textContent = 'Copy JSON'), 1400);
    });

    inspectorBody.querySelector('#sim-toggle-replay')?.addEventListener('click', () => {
      if (replayController.getState().active) {
        replayController.exit();
        void loadInstrumentAndStream();
      } else {
        feedManager.stop();
        const replayBars = generateSyntheticHistory({
          instrument: activeInstrument,
          timeframe: activeTimeframe,
          barCount: 160,
          endTimestampMs: Date.now(),
        });
        replayController.load(replayBars, activeInstrument.descriptor, activeTimeframe, 40);
      }
    });
    inspectorBody.querySelector('#replay-play')?.addEventListener('click', () => {
      if (replayController.getState().playing) replayController.pause();
      else replayController.play();
    });
    inspectorBody.querySelector('#replay-step')?.addEventListener('click', () => {
      replayController.stepForward();
    });
    inspectorBody.querySelector('#replay-restart')?.addEventListener('click', () => {
      replayController.restart();
    });
    inspectorBody.querySelector('#replay-speed')?.addEventListener('click', () => {
      const cur = replayController.getState().speed;
      const next: ReplaySpeed = cur === 1 ? 5 : cur === 5 ? 20 : 1;
      replayController.setSpeed(next);
    });
    inspectorBody.querySelector<HTMLInputElement>('#replay-scrub')?.addEventListener('input', (ev) => {
      const val = Number((ev.target as HTMLInputElement).value);
      replayController.seek(val);
    });
    inspectorBody.querySelector('#sim-gap')?.addEventListener('click', () => {
      replayController.injectScenario('missing_interval');
    });

    inspectorBody.querySelector('#sim-dup')?.addEventListener('click', () => {
      if (replayController.getState().active) replayController.injectScenario('duplicate');
      else faultAdapter.injectDuplicateTick();
    });
    inspectorBody.querySelector('#sim-ooo')?.addEventListener('click', () => {
      if (replayController.getState().active) replayController.injectScenario('delayed');
      else faultAdapter.injectOutOfOrderTick();
    });
    inspectorBody.querySelector('#sim-corr')?.addEventListener('click', () => {
      faultAdapter.injectHistoricalCorrection();
    });
    inspectorBody.querySelector('#sim-disc')?.addEventListener('click', () => {
      if (replayController.getState().active) replayController.injectScenario('disconnect_recover');
      else faultAdapter.injectDisconnect();
    });
    inspectorBody.querySelector('#sim-stale')?.addEventListener('click', () => {
      faultAdapter.injectStaleFeed(6_000);
    });
  }

  function renderDiagnosticsTab(): void {
    const d = chart.getDiagnostics();
    inspectorBody.innerHTML = `
      <h2 class="apex-section-title">Runtime Diagnostics</h2>
      <p class="apex-muted-note" style="margin:0 0 10px 0;">
        Live Canvas 2D paint &amp; core ingestion telemetry measured directly in this browser (120-frame rolling window).
      </p>
      <div class="apex-kv-grid">
        <span class="apex-kv-label">Stored Bars</span>
        <span class="apex-kv-val">${d.totalBarCount.toLocaleString()}</span>
        <span class="apex-kv-label">Visible Slice</span>
        <span class="apex-kv-val">${d.visibleBarCount} bars</span>
        <span class="apex-kv-label">Device Pixel Ratio</span>
        <span class="apex-kv-val">${d.devicePixelRatio.toFixed(2)}x</span>
        <span class="apex-kv-label">Last Paint</span>
        <span class="apex-kv-val">${d.lastFrameMs.toFixed(2)} ms</span>
        <span class="apex-kv-label">Frame p50</span>
        <span class="apex-kv-val">${d.p50FrameMs.toFixed(2)} ms</span>
        <span class="apex-kv-label">Frame p95</span>
        <span class="apex-kv-val">${d.p95FrameMs.toFixed(2)} ms</span>
        <span class="apex-kv-label">Frame p99</span>
        <span class="apex-kv-val">${d.p99FrameMs.toFixed(2)} ms</span>
        <span class="apex-kv-label">Last Tick Ingest</span>
        <span class="apex-kv-val">${d.lastIngestionMs.toFixed(3)} ms</span>
        <span class="apex-kv-label">Base / Overlay Frames</span>
        <span class="apex-kv-val">${d.baseFrames} / ${d.overlayFrames}</span>
      </div>
    `;
  }

  function renderContextTab(): void {
    const ctx = chart.getAnalysisContext({
      sourceMode:
        feedMode === 'live'
          ? 'live_twelve_data'
          : replayController.getState().active
            ? 'simulated_replay'
            : 'simulated_stream',
      exchange: feedMode === 'live' ? twelveDataAdapter.getMetadata().exchange : 'Synthetic Local',
      compareWithRangeA: pinnedRangeA?.requestedRange ?? null,
      focusedCandleTimestampMs: focusedCandleTs,
    });
    inspectorBody.innerHTML = renderAgentContextStudio(ctx);
    const jsonText = JSON.stringify(ctx, null, 2);
    inspectorBody.querySelector('#apex-ctx-copy')?.addEventListener('click', (ev) => {
      const btn = ev.currentTarget as HTMLButtonElement;
      void navigator.clipboard?.writeText(jsonText);
      btn.textContent = 'Copied!';
      setTimeout(() => (btn.textContent = 'Copy Context JSON'), 1400);
    });
    inspectorBody.querySelector('#apex-ctx-download')?.addEventListener('click', (ev) => {
      const btn = ev.currentTarget as HTMLButtonElement;
      const blob = new Blob([jsonText], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `apex-context-${ctx.source.symbol.replaceAll('/', '-').toLowerCase()}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      btn.textContent = 'Downloaded!';
      setTimeout(() => (btn.textContent = 'Download JSON'), 1400);
    });
  }

  function renderInspector(): void {
    if (inspectorEl.hidden) return;
    tabRangeBtn.classList.toggle('is-active', activeTab === 'range');
    tabIntegrityBtn.classList.toggle('is-active', activeTab === 'integrity');
    tabContextBtn.classList.toggle('is-active', activeTab === 'context');
    tabDiagBtn.classList.toggle('is-active', activeTab === 'diagnostics');
    if (activeTab === 'range') {
      renderRangeTab();
    } else if (activeTab === 'integrity') {
      renderIntegrityTab();
    } else if (activeTab === 'context') {
      renderContextTab();
    } else {
      renderDiagnosticsTab();
    }
  }

  async function loadInstrumentAndStream(): Promise<void> {
    latestAnalysis = null;
    referenceOpen = activeInstrument.basePrice;
    syncModeBadge();
    if (feedMode === 'live') {
      feedManager.stop();
      replayController.exit();
      if (!TWELVE_DATA_SUPPORTED_TIMEFRAMES.includes(activeTimeframe)) {
        activeTimeframe = '1m';
        for (const btn of Array.from(tfGroup.querySelectorAll<HTMLButtonElement>('button[data-tf]'))) {
          btn.classList.toggle('is-active', btn.dataset['tf'] === activeTimeframe);
        }
      }
      await liveFeedManager.connect(activeInstrument.descriptor, activeTimeframe);
    } else {
      liveFeedManager.stop();
      await feedManager.connect(activeInstrument.descriptor, activeTimeframe);
    }
    const vr = chart.getVisibleRange();
    if (vr) {
      const analysis = chart.getRangeAnalysis({ fromMs: vr.fromMs, toMs: vr.toMs });
      if (analysis.metrics.startOpen !== null) referenceOpen = analysis.metrics.startOpen;
      if (analysis.metrics.endClose !== null) updateLivePrice(analysis.metrics.endClose);
    }
    updateStatusBar(chart.getDataQuality());
    renderInspector();
  }

  feedModeBtn.addEventListener('click', () => {
    void (async () => {
      if (feedMode === 'live') {
        feedMode = 'simulated';
        await loadInstrumentAndStream();
        return;
      }
      const health = await twelveDataAdapter.checkGatewayHealth();
      if (!health.ok || !health.configured) {
        feedModeBtn.textContent = 'Gateway Offline';
        setTimeout(() => syncModeBadge(), 2000);
        return;
      }
      feedMode = 'live';
      await loadInstrumentAndStream();
    })();
  });

  chart.subscribe('crosshairMove', (payload) => {
    if (payload.candle) {
      updateOhlcStrip(payload.candle);
      latestHoveredCandleTs = payload.candle.timestampMs;
    }
  });

  // Click any candle on the chart (when not in range-drag mode) to lock it in Market Event Microscope
  chartMount.addEventListener('click', (ev) => {
    if (ev.shiftKey || rangeModeEnabled || latestHoveredCandleTs === null) return;
    focusedCandleTs = latestHoveredCandleTs;
    if (!inspectorEl.hidden && (activeTab === 'integrity' || activeTab === 'context')) {
      renderInspector();
    }
  });

  chart.subscribe('visibleRangeChange', () => {
    returnLiveBtn.hidden = chart.isAtLiveEdge();
  });

  chart.subscribe('rangeSelected', (analysis) => {
    latestAnalysis = analysis;
    if (analysis) {
      activeTab = 'range';
      inspectorEl.hidden = false;
      chart.resize();
    }
    renderInspector();
  });

  chart.subscribe('dataQualityEvent', () => {
    updateStatusBar(chart.getDataQuality());
    if (!inspectorEl.hidden && activeTab === 'integrity') {
      renderInspector();
    }
  });

  chart.subscribe('connectionStateChange', () => {
    updateStatusBar(chart.getDataQuality());
    if (!inspectorEl.hidden && activeTab === 'integrity') {
      renderInspector();
    }
  });

  // Periodic live price & diagnostics refresh
  const pricePollTimer = setInterval(() => {
    const vr = chart.getVisibleRange();
    if (!vr) return;
    const analysis = chart.getRangeAnalysis({ fromMs: vr.toMs, toMs: vr.toMs });
    if (analysis.metrics.endClose !== null) {
      updateLivePrice(analysis.metrics.endClose);
    }
    updateStatusBar(chart.getDataQuality());
    if (!inspectorEl.hidden && activeTab === 'diagnostics') {
      renderDiagnosticsTab();
    }
  }, 1_000);

  symbolSelect.addEventListener('change', () => {
    const found = SYNTHETIC_INSTRUMENTS.find((i) => i.descriptor.id === symbolSelect.value);
    if (found) {
      activeInstrument = found;
      void loadInstrumentAndStream();
    }
  });

  tfGroup.addEventListener('click', (ev) => {
    const target = (ev.target as HTMLElement).closest<HTMLButtonElement>('button[data-tf]');
    if (!target || !target.dataset['tf']) return;
    activeTimeframe = target.dataset['tf'] as Timeframe;
    for (const btn of Array.from(tfGroup.querySelectorAll('button'))) {
      btn.classList.toggle('is-active', btn === target);
    }
    void loadInstrumentAndStream();
  });

  modeGroup.addEventListener('click', (ev) => {
    const target = (ev.target as HTMLElement).closest<HTMLButtonElement>('button[data-mode]');
    if (!target || !target.dataset['mode']) return;
    chart.setRenderMode(target.dataset['mode'] as SeriesRenderMode);
    for (const btn of Array.from(modeGroup.querySelectorAll('button'))) {
      btn.classList.toggle('is-active', btn === target);
    }
  });

  scaleGroup.addEventListener('click', (ev) => {
    const target = (ev.target as HTMLElement).closest<HTMLButtonElement>('button[data-scale]');
    if (!target || !target.dataset['scale']) return;
    chart.setPriceScaleMode(target.dataset['scale'] as PriceScaleMode);
    for (const btn of Array.from(scaleGroup.querySelectorAll('button'))) {
      btn.classList.toggle('is-active', btn === target);
    }
  });

  lensBtn.addEventListener('click', () => {
    if (inspectorEl.hidden || activeTab !== 'integrity') {
      lensEnabled = true;
      lensBtn.classList.add('is-active');
      chart.setIntegrityLensVisible(true);
      activeTab = 'integrity';
      inspectorEl.hidden = false;
      chart.resize();
      renderInspector();
    } else {
      lensEnabled = !lensEnabled;
      lensBtn.classList.toggle('is-active', lensEnabled);
      chart.setIntegrityLensVisible(lensEnabled);
    }
  });

  rangeBtn.addEventListener('click', () => {
    if (inspectorEl.hidden || activeTab !== 'range') {
      rangeModeEnabled = true;
      rangeBtn.classList.add('is-active');
      chart.setRangeSelectionMode(true);
      activeTab = 'range';
      inspectorEl.hidden = false;
      chart.resize();
      renderInspector();
    } else {
      rangeModeEnabled = !rangeModeEnabled;
      rangeBtn.classList.toggle('is-active', rangeModeEnabled);
      chart.setRangeSelectionMode(rangeModeEnabled);
    }
  });

  autoScaleBtn.addEventListener('click', () => {
    chart.setAutoScalePrice(true);
  });

  returnLiveBtn.addEventListener('click', () => {
    chart.jumpToLive();
    returnLiveBtn.hidden = true;
  });

  tabRangeBtn.addEventListener('click', () => {
    activeTab = 'range';
    renderInspector();
  });

  tabIntegrityBtn.addEventListener('click', () => {
    activeTab = 'integrity';
    renderInspector();
  });

  tabContextBtn.addEventListener('click', () => {
    activeTab = 'context';
    renderInspector();
  });

  tabDiagBtn.addEventListener('click', () => {
    activeTab = 'diagnostics';
    renderInspector();
  });

  expExploreBtn.addEventListener('click', () => {
    if (replayController.getState().active) {
      replayController.exit();
      void loadInstrumentAndStream();
    }
    expExploreBtn.classList.add('is-active');
    expReplayBtn.classList.remove('is-active');
  });

  expReplayBtn.addEventListener('click', () => {
    if (feedMode === 'live') {
      feedMode = 'simulated';
      liveFeedManager.stop();
    }
    if (!replayController.getState().active) {
      feedManager.stop();
      const history = generateSyntheticHistory({
        instrument: activeInstrument,
        timeframe: activeTimeframe,
        barCount: 180,
        endTimestampMs: Date.now(),
      });
      replayController.load(history, activeInstrument.descriptor, activeTimeframe, 60);
    }
    expReplayBtn.classList.add('is-active');
    expExploreBtn.classList.remove('is-active');
    activeTab = 'integrity';
    inspectorEl.hidden = false;
    chart.resize();
    renderInspector();
  });

  function toggleHelp(): void {
    helpPopover.hidden = !helpPopover.hidden;
    if (!helpPopover.hidden) {
      helpPopover.innerHTML = renderHelpModalContent();
      helpPopover.querySelector('#apex-help-close')?.addEventListener('click', () => {
        helpPopover.hidden = true;
      });
      helpPopover.querySelector('#apex-help-reset-view')?.addEventListener('click', () => {
        chart.setAutoScalePrice(true);
        chart.jumpToLive();
        helpPopover.hidden = true;
      });
      for (const btn of Array.from(helpPopover.querySelectorAll<HTMLButtonElement>('button[data-walk]'))) {
        btn.addEventListener('click', () => {
          const step = btn.dataset['walk'];
          helpPopover.hidden = true;
          if (step === '1') {
            chart.setAutoScalePrice(true);
            chart.jumpToLive();
          } else if (step === '2') {
            const vr = chart.getVisibleRange();
            if (vr) focusedCandleTs = vr.toMs;
            activeTab = 'integrity';
            inspectorEl.hidden = false;
            chart.resize();
            renderInspector();
          } else if (step === '3') {
            if (feedMode === 'simulated' && !replayController.getState().active) {
              faultAdapter.injectDuplicateTick();
            }
            activeTab = 'integrity';
            inspectorEl.hidden = false;
            chart.resize();
            renderInspector();
          } else if (step === '4') {
            const vr = chart.getVisibleRange();
            if (vr) {
              const mid = Math.round((vr.fromMs + vr.toMs) / 2);
              pinnedRangeA = chart.getRangeAnalysis({ fromMs: vr.fromMs, toMs: mid });
              chart.setSelectedRange({ fromMs: mid, toMs: vr.toMs });
            }
          } else if (step === '5') {
            activeTab = 'context';
            inspectorEl.hidden = false;
            chart.resize();
            renderInspector();
          } else if (step === '6') {
            expReplayBtn.click();
          } else if (step === '7') {
            playground.open();
          }
        });
      }
    }
  }
  helpBtn.addEventListener('click', toggleHelp);

  // Theme switcher (Light / Dark) updating both CSS tokens & Canvas 2D renderer without teardown
  const themeBtn = root.querySelector<HTMLButtonElement>('#apex-theme-btn')!;
  const LIGHT_CHART_THEME = {
    background: '#F8FAFC',
    gridColor: '#E2E8F0',
    textPrimary: '#0F172A',
    textSecondary: '#475569',
    bullColor: '#059669',
    bearColor: '#DC2626',
    accentColor: '#0D9488',
    warningColor: '#D97706',
  };
  const DARK_CHART_THEME = {
    background: '#0B0E11',
    gridColor: '#171D26',
    textPrimary: '#E6EDF3',
    textSecondary: '#8B949E',
    bullColor: '#10B981',
    bearColor: '#EF4444',
    accentColor: '#2DD4BF',
    warningColor: '#F59E0B',
  };
  let activeTheme: 'dark' | 'light' = 'dark';
  function applyTheme(next: 'dark' | 'light'): void {
    activeTheme = next;
    document.documentElement.dataset['theme'] = next;
    themeBtn.textContent = next === 'dark' ? 'Light' : 'Dark';
    chart.setTheme(next === 'light' ? LIGHT_CHART_THEME : DARK_CHART_THEME);
    try {
      window.localStorage.setItem('apex_theme', next);
    } catch {
      // ignore
    }
  }
  try {
    const savedTheme = window.localStorage.getItem('apex_theme');
    if (savedTheme === 'light' || savedTheme === 'dark') applyTheme(savedTheme);
  } catch {
    // ignore
  }
  themeBtn.addEventListener('click', () => applyTheme(activeTheme === 'dark' ? 'light' : 'dark'));

  // Simple vs Pro presentation mode (progressive disclosure using the same underlying SDK)
  const expSimpleBtn = root.querySelector<HTMLButtonElement>('#exp-simple')!;
  const expProBtn = root.querySelector<HTMLButtonElement>('#exp-pro')!;
  function applyExperienceMode(mode: 'simple' | 'pro', switchChartMode = false): void {
    document.documentElement.dataset['experience'] = mode;
    expSimpleBtn.classList.toggle('is-active', mode === 'simple');
    expProBtn.classList.toggle('is-active', mode === 'pro');
    if (switchChartMode) {
      const renderMode: SeriesRenderMode = mode === 'simple' ? 'line' : 'candlestick';
      chart.setRenderMode(renderMode);
      for (const b of Array.from(modeGroup.querySelectorAll<HTMLButtonElement>('button'))) {
        b.classList.toggle('is-active', b.dataset['mode'] === renderMode);
      }
    }
    try {
      window.localStorage.setItem('apex_experience_mode', mode);
    } catch {
      // ignore
    }
    chart.resize();
  }
  expSimpleBtn.addEventListener('click', () => applyExperienceMode('simple', false));
  expProBtn.addEventListener('click', () => applyExperienceMode('pro', false));

  // Bounded Market Discovery Modal (search + asset categories + recent instruments)
  const marketTrigger = root.querySelector<HTMLButtonElement>('#apex-market-trigger')!;
  const instrumentLabelEl = root.querySelector<HTMLElement>('#apex-instrument-label')!;
  const marketModal = root.querySelector<HTMLElement>('#apex-market-modal')!;
  let marketQuery = '';
  let marketCategory: AssetCategory = 'all';
  let remoteSymbols: MarketCatalogItem[] = [];
  let marketSearchTimer: number | null = null;

  function updateInstrumentLabel(): void {
    instrumentLabelEl.textContent = activeInstrument.descriptor.symbol;
  }
  updateInstrumentLabel();

  function renderMarketModal(): void {
    const catalog = buildLocalCatalog(SYNTHETIC_INSTRUMENTS, feedMode === 'live');
    marketModal.innerHTML = renderMarketDiscoveryModalHtml({
      query: marketQuery,
      category: marketCategory,
      items: catalog,
      remoteResults: remoteSymbols,
      recent: getRecentSymbols(),
    });
    const searchInput = marketModal.querySelector<HTMLInputElement>('#apex-market-search');
    if (searchInput) {
      searchInput.focus();
      searchInput.setSelectionRange(searchInput.value.length, searchInput.value.length);
      searchInput.addEventListener('input', () => {
        marketQuery = searchInput.value;
        if (marketSearchTimer !== null) window.clearTimeout(marketSearchTimer);
        if (feedMode === 'live' && marketQuery.trim().length >= 2) {
          marketSearchTimer = window.setTimeout(async () => {
            try {
              const r = await fetch(`/api/symbols?q=${encodeURIComponent(marketQuery.trim())}`);
              const j = await r.json();
              if (Array.isArray(j.data)) {
                remoteSymbols = j.data
                  .filter((d: { symbol: string }) => !SYNTHETIC_INSTRUMENTS.some((s) => s.descriptor.symbol === d.symbol))
                  .map((d: { symbol: string; name: string; exchange: string; type: string }) => ({
                    symbol: d.symbol,
                    name: d.name,
                    category: d.type.toLowerCase().includes('crypto') ? 'crypto' : d.type.toLowerCase().includes('forex') ? 'forex' : 'equity',
                    exchange: d.exchange,
                    availability: 'Historical / Delayed' as const,
                    supportedInChart: false,
                  }));
                renderMarketModal();
              }
            } catch {
              // ignore network errors
            }
          }, 260);
        } else {
          remoteSymbols = [];
          renderMarketModal();
        }
      });
    }
    marketModal.querySelector('#apex-market-close')?.addEventListener('click', () => {
      marketModal.hidden = true;
    });
    for (const btn of Array.from(marketModal.querySelectorAll<HTMLButtonElement>('button[data-cat]'))) {
      btn.addEventListener('click', () => {
        marketCategory = (btn.dataset['cat'] as AssetCategory) ?? 'all';
        renderMarketModal();
      });
    }
    for (const row of Array.from(marketModal.querySelectorAll<HTMLButtonElement>('button[data-pick-symbol]'))) {
      row.addEventListener('click', () => {
        const sym = row.dataset['pickSymbol'] ?? '';
        const supported = row.dataset['supported'] === '1';
        if (!supported) {
          const notice = marketModal.querySelector<HTMLElement>('#apex-market-notice');
          if (notice) {
            notice.textContent = `${sym} was found in Twelve Data metadata, but is outside the active real-time demo allowlist (BTC/USD, ETH/USD, EUR/USD, AAPL) to protect API credits.`;
            notice.hidden = false;
          }
          return;
        }
        const match = SYNTHETIC_INSTRUMENTS.find((s) => s.descriptor.symbol === sym);
        if (match) {
          symbolSelect.value = match.descriptor.id;
          symbolSelect.dispatchEvent(new Event('change'));
          updateInstrumentLabel();
          recordRecentSymbol(sym);
          marketModal.hidden = true;
        }
      });
    }
  }
  marketTrigger.addEventListener('click', () => {
    marketQuery = '';
    remoteSymbols = [];
    marketModal.hidden = false;
    renderMarketModal();
  });
  marketModal.addEventListener('click', (ev) => {
    if (ev.target === marketModal) marketModal.hidden = true;
  });

  // Real 8-Step Interactive Spotlight Onboarding Tour
  const tour = createOnboardingTour([
    {
      id: 'axes',
      targetSelector: '#apex-chart-mount',
      title: '1. Reading the Market Chart',
      body: 'Time flows from left to right along the bottom axis. Price moves up and down along the right axis. The highlighted badge on the right shows the latest price.',
      actionHint: 'Move your cursor across the chart to see exact prices at any moment.',
    },
    {
      id: 'candle',
      targetSelector: '#apex-mode-group',
      title: '2. Line vs. Candlestick View',
      body: 'Line charts show the closing price trend cleanly. Candlesticks pack four prices into one bar: Open, High, Low, and Close.',
      visualHtml: ANNOTATED_CANDLE_SVG,
      actionHint: 'Toggle between Line and Candles anytime without losing your place.',
    },
    {
      id: 'navigate',
      targetSelector: '#apex-tf-group',
      title: '3. Zoom, Pan & Timeframes',
      body: 'Drag the chart to scroll through history, scroll your mouse wheel (or pinch on touch) to zoom, and pick a timeframe like 1m, 5m, or 1h.',
      actionHint: 'Click Reset in the top bar whenever you want to return to the latest prices.',
    },
    {
      id: 'microscope',
      targetSelector: '#apex-toggle-lens',
      title: '4. Understand Any Candle',
      body: 'Click any candle on the chart to open "Understand This Candle" — a visual OHLC diagram showing whether the candle is still forming or finalized, plus where its data came from.',
      onEnter: () => {
        const vr = chart.getVisibleRange();
        if (vr) focusedCandleTs = vr.toMs;
        activeTab = 'integrity';
        inspectorEl.hidden = false;
        chart.resize();
        renderInspector();
      },
    },
    {
      id: 'range',
      targetSelector: '#apex-toggle-range',
      title: '5. Analyze a Time Period',
      body: 'Hold Shift and drag across the chart (or click Analyze) to see plain-English explanations of Return, Largest Drop (Max Drawdown), Volatility, and Data Availability.',
      onEnter: () => {
        const vr = chart.getVisibleRange();
        if (vr) chart.setSelectedRange({ fromMs: Math.round((vr.fromMs + vr.toMs) / 2), toMs: vr.toMs });
      },
    },
    {
      id: 'quality',
      targetSelector: '#apex-mode-badge',
      title: '6. Data Quality & Source Honesty',
      body: 'APEX always labels whether prices are Simulated, Replay, or Live Twelve Data, and highlights missing time intervals rather than inventing fake bars.',
    },
    {
      id: 'compare',
      targetSelector: '#apex-inspector',
      title: '7. Compare Two Periods (Base-100)',
      body: 'Pin any selected period as Range A, then select Range B to compare both periods on a normalized Base-100 curve that breaks honestly across missing intervals.',
      onEnter: () => {
        const vr = chart.getVisibleRange();
        if (vr) {
          const mid = Math.round((vr.fromMs + vr.toMs) / 2);
          pinnedRangeA = chart.getRangeAnalysis({ fromMs: vr.fromMs, toMs: mid });
          chart.setSelectedRange({ fromMs: mid, toMs: vr.toMs });
        }
      },
    },
    {
      id: 'developer',
      targetSelector: '#apex-persona-toggle',
      title: '8. Pro Mode, Agent Export & Reusable SDK',
      body: 'Switch between Simple and Pro anytime. In Pro mode, open Context for AI-agent JSON export or API Lab to test the standalone zero-dependency createChart() SDK.',
    },
  ]);

  // First-Use Welcome Modal (skippable, remembers choice locally, reopenable anytime)
  const welcomeModal = root.querySelector<HTMLElement>('#apex-welcome-modal')!;
  function openWelcomeModal(): void {
    welcomeModal.hidden = false;
    welcomeModal.innerHTML = renderWelcomeModalHtml();
    const markSeen = () => {
      welcomeModal.hidden = true;
      try {
        window.localStorage.setItem('apex_welcome_seen', '1');
      } catch {
        // ignore
      }
    };
    welcomeModal.querySelector('#apex-welcome-skip')?.addEventListener('click', markSeen);
    welcomeModal.querySelector('#apex-welcome-skip-x')?.addEventListener('click', markSeen);
    for (const card of Array.from(welcomeModal.querySelectorAll<HTMLButtonElement>('button[data-persona]'))) {
      card.addEventListener('click', () => {
        const persona = card.dataset['persona'] as UserPersona;
        markSeen();
        if (persona === 'beginner') {
          applyExperienceMode('simple', true);
          tour.start(0);
        } else if (persona === 'analyst') {
          applyExperienceMode('pro', true);
        } else if (persona === 'developer') {
          applyExperienceMode('pro', false);
          playground.open();
        }
      });
    }
  }
  welcomeModal.addEventListener('click', (ev) => {
    if (ev.target === welcomeModal) {
      welcomeModal.hidden = true;
      try {
        window.localStorage.setItem('apex_welcome_seen', '1');
      } catch {
        // ignore
      }
    }
  });

  // Restore saved presentation mode or show optional First-Use Welcome Modal
  try {
    const savedExp = window.localStorage.getItem('apex_experience_mode');
    if (savedExp === 'simple' || savedExp === 'pro') {
      applyExperienceMode(savedExp, false);
    }
    if (window.localStorage.getItem('apex_onboarding_dismissed') !== '1') {
      onboardingBar.hidden = false;
    }
    if (window.localStorage.getItem('apex_welcome_seen') !== '1') {
      openWelcomeModal();
    }
  } catch {
    // ignore storage errors
  }
  root.querySelector('#apex-onboard-dismiss')?.addEventListener('click', () => {
    onboardingBar.hidden = true;
    try {
      window.localStorage.setItem('apex_onboarding_dismissed', '1');
    } catch {
      // ignore
    }
    chart.resize();
  });
  root.querySelector('#apex-onboard-tour')?.addEventListener('click', () => tour.start(0));
  root.querySelector('#apex-onboard-guide')?.addEventListener('click', openWelcomeModal);
  root.querySelector('#apex-onboard-reset')?.addEventListener('click', () => {
    chart.setAutoScalePrice(true);
    chart.jumpToLive();
  });

  closeInspectorBtn.addEventListener('click', () => {
    inspectorEl.hidden = true;
    chart.resize();
  });

  window.addEventListener('keydown', (ev) => {
    if (ev.target instanceof HTMLInputElement || ev.target instanceof HTMLSelectElement) return;
    if (ev.key === 'i' || ev.key === 'I') {
      lensBtn.click();
    } else if (ev.key === 'r' || ev.key === 'R') {
      rangeBtn.click();
    } else if (ev.key === '?') {
      toggleHelp();
    } else if (ev.key === 'Escape' && !helpPopover.hidden) {
      helpPopover.hidden = true;
    }
  });

  const playgroundHost = root.querySelector<HTMLElement>('#apex-playground-host')!;
  const playground = createDeveloperPlayground(playgroundHost);
  root.querySelector<HTMLButtonElement>('#apex-open-playground')!.addEventListener('click', () => {
    playground.open();
  });

  window.addEventListener('beforeunload', () => {
    clearInterval(pricePollTimer);
    playground.destroy();
    replayController.destroy();
    liveFeedManager.destroy();
    feedManager.destroy();
    chart.destroy();
  });

  // Explicit opt-in via ?mode=live when running alongside the local secure gateway
  if (new URLSearchParams(window.location.search).get('mode') === 'live') {
    void (async () => {
      const health = await twelveDataAdapter.checkGatewayHealth();
      if (health.ok && health.configured) {
        feedMode = 'live';
      }
      await loadInstrumentAndStream();
    })();
  } else {
    void loadInstrumentAndStream();
  }
}

const rootElement = document.getElementById('apex-root');
if (rootElement) {
  mountTerminal(rootElement);
}
