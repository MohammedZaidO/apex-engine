import './styles.css';
import {
  DEFAULT_CHART_OPTIONS,
  RANGE_ANALYSIS_SCHEMA_VERSION,
  TIMEFRAME_MS,
} from '../api/index.ts';

function mountFoundationShell(root: HTMLElement): void {
  const defaultIntervalSec = TIMEFRAME_MS[DEFAULT_CHART_OPTIONS.timeframe] / 1_000;

  root.innerHTML = `
    <div class="apex-shell">
      <header class="apex-topbar">
        <div class="apex-brand">
          <span class="apex-brand-dot" aria-hidden="true"></span>
          <span>APEX ENGINE</span>
        </div>
        <div class="apex-meta">
          BATCH 1 FOUNDATION &middot; DEFAULT TF ${DEFAULT_CHART_OPTIONS.timeframe} (${defaultIntervalSec}s) &middot; SCHEMA v${RANGE_ANALYSIS_SCHEMA_VERSION}
        </div>
      </header>
      <main class="apex-stage">
        <section class="apex-placeholder" aria-label="Engine foundation status">
          <h1>Market intelligence. Engineered from the ground up.</h1>
          <p>
            Batch 1 foundation initialized: strict portable TypeScript core contracts,
            zero runtime dependencies, and terminal design tokens ready for Batch 2
            core math and Canvas 2D renderer implementation.
          </p>
        </section>
      </main>
      <footer class="apex-statusbar">
        <span>FEED: UNBOUND (BATCH 3)</span>
        <span>CORE: ZERO-DOM ES2022</span>
      </footer>
    </div>
  `;
}

const rootElement = document.getElementById('apex-root');
if (rootElement) {
  mountFoundationShell(rootElement);
}
