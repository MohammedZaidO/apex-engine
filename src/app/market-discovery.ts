import type { SyntheticInstrument } from '../feeds/index.ts';

export type AssetCategory = 'all' | 'crypto' | 'forex' | 'equity';

export interface MarketCatalogItem {
  readonly symbol: string;
  readonly name: string;
  readonly category: Exclude<AssetCategory, 'all'>;
  readonly exchange: string;
  readonly availability: 'Simulated (Local)' | 'Live (Twelve Data)' | 'Historical / Delayed';
  readonly supportedInChart: boolean;
}

const RECENT_KEY = 'apex_recent_symbols';

export function getRecentSymbols(): string[] {
  try {
    const raw = window.localStorage.getItem(RECENT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string').slice(0, 5) : [];
  } catch {
    return [];
  }
}

export function recordRecentSymbol(symbol: string): void {
  try {
    const next = [symbol, ...getRecentSymbols().filter((s) => s !== symbol)].slice(0, 5);
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
}

const HUMAN_NAMES: Record<string, string> = {
  'BTC/USD': 'Bitcoin / US Dollar',
  'ETH/USD': 'Ethereum / US Dollar',
  'EUR/USD': 'Euro / US Dollar',
  AAPL: 'Apple Inc.',
};

export function buildLocalCatalog(
  instruments: readonly SyntheticInstrument[],
  isLiveMode: boolean,
): readonly MarketCatalogItem[] {
  return instruments.map((inst) => {
    const ac = inst.descriptor.assetClass;
    const cat: Exclude<AssetCategory, 'all'> =
      ac === 'crypto' ? 'crypto' : ac === 'forex' ? 'forex' : 'equity';
    const isTwelveDataSupported =
      inst.descriptor.symbol === 'BTC/USD' ||
      inst.descriptor.symbol === 'ETH/USD' ||
      inst.descriptor.symbol === 'EUR/USD' ||
      inst.descriptor.symbol === 'AAPL';
    return {
      symbol: inst.descriptor.symbol,
      name: HUMAN_NAMES[inst.descriptor.symbol] ?? inst.descriptor.symbol,
      category: cat,
      exchange:
        cat === 'crypto' ? 'Binance / Crypto 24×7' : cat === 'forex' ? 'Interbank FX' : 'NASDAQ (US Market Hours)',
      availability: isLiveMode && isTwelveDataSupported ? 'Live (Twelve Data)' : 'Simulated (Local)',
      supportedInChart: true,
    };
  });
}

export function renderMarketDiscoveryModalHtml(params: {
  readonly query: string;
  readonly category: AssetCategory;
  readonly items: readonly MarketCatalogItem[];
  readonly remoteResults: readonly MarketCatalogItem[];
  readonly recent: readonly string[];
}): string {
  const esc = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const q = params.query.trim().toLowerCase();
  const filteredLocal = params.items.filter((it) => {
    if (params.category !== 'all' && it.category !== params.category) return false;
    if (!q) return true;
    return it.symbol.toLowerCase().includes(q) || it.name.toLowerCase().includes(q) || it.exchange.toLowerCase().includes(q);
  });

  const combined = [...filteredLocal, ...params.remoteResults];
  const rowsHtml =
    combined.length > 0
      ? combined
          .map(
            (it) => `
        <button type="button" class="apex-market-row" data-pick-symbol="${esc(it.symbol)}" data-supported="${it.supportedInChart ? '1' : '0'}">
          <div>
            <div style="font-weight:700;font-size:13px;color:var(--apex-text-primary);">${esc(it.symbol)} <span style="font-weight:400;color:var(--apex-text-secondary);">· ${esc(it.name)}</span></div>
            <div style="font-size:11px;color:var(--apex-text-muted);">${esc(it.exchange)} · ${esc(it.category.toUpperCase())}</div>
          </div>
          <span style="font-size:10.5px;font-weight:600;padding:2px 7px;border-radius:4px;border:1px solid var(--apex-border);background:var(--apex-bg-surface);color:${it.supportedInChart ? 'var(--apex-accent-teal)' : 'var(--apex-warn)'};">
            ${esc(it.availability)}
          </span>
        </button>`,
          )
          .join('')
      : `<div style="padding:16px;text-align:center;color:var(--apex-text-secondary);font-size:12.5px;">No matching supported instrument found for "<strong>${esc(params.query)}</strong>". Try BTC/USD, ETH/USD, EUR/USD, or AAPL.</div>`;

  const recentHtml =
    params.recent.length > 0
      ? `<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:10px;font-size:11px;color:var(--apex-text-secondary);">
          <span>Recent:</span>
          ${params.recent.map((s) => `<button type="button" class="apex-btn" data-pick-symbol="${esc(s)}" data-supported="1">${esc(s)}</button>`).join('')}
        </div>`
      : '';

  const catBtn = (c: AssetCategory, label: string) =>
    `<button type="button" class="apex-btn ${params.category === c ? 'is-active' : ''}" data-cat="${c}">${label}</button>`;

  return `
    <div class="apex-modal-card" role="dialog" aria-modal="true" aria-label="Market Discovery">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
        <h2 style="margin:0;font-size:16px;">Select Market Instrument</h2>
        <button type="button" id="apex-market-close" class="apex-btn" aria-label="Close">&times;</button>
      </div>
      <input id="apex-market-search" type="search" value="${esc(params.query)}" placeholder="Search by symbol or name (e.g. BTC/USD, EUR/USD, AAPL)..." style="width:100%;padding:8px 10px;border-radius:6px;border:1px solid var(--apex-border);background:var(--apex-bg-elevated);color:var(--apex-text-primary);font-size:13px;margin-bottom:10px;" />
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:10px;">
        <div class="apex-segmented">
          ${catBtn('all', 'All')}
          ${catBtn('crypto', 'Crypto')}
          ${catBtn('forex', 'Forex')}
          ${catBtn('equity', 'Equities')}
        </div>
        <span style="font-size:11px;color:var(--apex-text-muted);">Availability clearly labelled per feed</span>
      </div>
      ${recentHtml}
      <div style="max-height:280px;overflow-y:auto;">${rowsHtml}</div>
      <div id="apex-market-notice" style="margin-top:8px;font-size:11.5px;color:var(--apex-warn);" hidden></div>
    </div>
  `;
}
