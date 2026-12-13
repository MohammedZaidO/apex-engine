export type UserPersona = 'beginner' | 'analyst' | 'developer';

export interface TourStep {
  readonly id: string;
  readonly targetSelector: string;
  readonly title: string;
  readonly body: string;
  readonly visualHtml?: string;
  readonly actionHint?: string;
  readonly onEnter?: () => void;
}

const ANNOTATED_CANDLE_SVG = `
  <svg viewBox="0 0 280 116" width="100%" height="116" role="img" aria-label="Annotated candlestick diagram showing Open, High, Low, and Close" style="display:block;margin:8px 0;background:var(--apex-bg-elevated);border:1px solid var(--apex-border);border-radius:6px;">
    <!-- Bullish candle -->
    <line x1="72" y1="18" x2="72" y2="98" stroke="var(--apex-bull)" stroke-width="2" />
    <rect x="62" y="38" width="20" height="40" rx="2" fill="var(--apex-bull)" />
    <text x="16" y="22" fill="var(--apex-text-primary)" font-size="10" font-weight="600">High</text>
    <line x1="42" y1="19" x2="68" y2="19" stroke="var(--apex-text-muted)" stroke-dasharray="2 2" />
    <text x="92" y="42" fill="var(--apex-bull)" font-size="10" font-weight="600">Close (higher)</text>
    <text x="92" y="80" fill="var(--apex-text-secondary)" font-size="10">Open (start)</text>
    <text x="16" y="100" fill="var(--apex-text-primary)" font-size="10" font-weight="600">Low</text>
    <line x1="42" y1="97" x2="68" y2="97" stroke="var(--apex-text-muted)" stroke-dasharray="2 2" />
    <text x="72" y="111" text-anchor="middle" fill="var(--apex-bull)" font-size="9.5" font-weight="700">Price went UP</text>
    <!-- Bearish candle -->
    <line x1="212" y1="22" x2="212" y2="96" stroke="var(--apex-bear)" stroke-width="2" />
    <rect x="202" y="40" width="20" height="36" rx="2" fill="var(--apex-bear)" />
    <text x="230" y="44" fill="var(--apex-text-secondary)" font-size="10">Open</text>
    <text x="230" y="78" fill="var(--apex-bear)" font-size="10" font-weight="600">Close</text>
    <text x="212" y="111" text-anchor="middle" fill="var(--apex-bear)" font-size="9.5" font-weight="700">Price went DOWN</text>
  </svg>
`;

export function renderWelcomeModalHtml(): string {
  return `
    <div class="apex-modal-card" role="dialog" aria-modal="true" aria-labelledby="apex-welcome-title">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;">
        <div style="display:inline-flex;align-items:center;gap:8px;font-weight:700;font-size:13px;color:var(--apex-accent-teal);">
          <span class="apex-brand-dot" aria-hidden="true"></span>
          <span>APEX ENGINE</span>
        </div>
        <button type="button" id="apex-welcome-skip-x" class="apex-btn" aria-label="Skip welcome">Skip &times;</button>
      </div>
      <h1 id="apex-welcome-title" style="margin:12px 0 6px;font-size:21px;line-height:1.25;letter-spacing:-0.01em;">
        Welcome to APEX
      </h1>
      <p style="margin:0;font-size:13.5px;line-height:1.5;color:var(--apex-text-secondary);">
        Explore market prices, understand their movements, and inspect the quality of the data behind them.
      </p>

      <div class="apex-welcome-grid">
        <button type="button" class="apex-persona-card" data-persona="beginner">
          <span class="apex-persona-title">I'm new to market charts</span>
          <span class="apex-persona-desc">Start in a calm, simplified view with a clean line chart and a short interactive walkthrough.</span>
        </button>
        <button type="button" class="apex-persona-card" data-persona="analyst">
          <span class="apex-persona-title">I already understand charts</span>
          <span class="apex-persona-desc">Jump straight into full candlestick analysis, range comparison, data quality, and replay.</span>
        </button>
        <button type="button" class="apex-persona-card" data-persona="developer">
          <span class="apex-persona-title">I'm a developer</span>
          <span class="apex-persona-desc">Explore the reusable zero-dependency SDK, architecture diagram, live sandbox, and benchmarks.</span>
        </button>
      </div>

      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;padding-top:10px;border-top:1px solid var(--apex-border);font-size:11.5px;color:var(--apex-text-secondary);">
        <span>You can switch between <strong>Simple</strong> and <strong>Pro</strong> modes or reopen this guide anytime via <strong>?</strong>.</span>
        <button type="button" id="apex-welcome-skip" class="apex-btn apex-btn-outline">Skip to chart</button>
      </div>
    </div>
  `;
}

export function createOnboardingTour(steps: readonly TourStep[]): {
  start(stepIndex?: number): void;
  stop(): void;
  isActive(): boolean;
} {
  let active = false;
  let currentIndex = 0;
  let spotlightEl: HTMLDivElement | null = null;
  let popoverEl: HTMLDivElement | null = null;
  let keyHandler: ((ev: KeyboardEvent) => void) | null = null;
  let resizeHandler: (() => void) | null = null;

  function cleanup(): void {
    active = false;
    spotlightEl?.remove();
    popoverEl?.remove();
    spotlightEl = null;
    popoverEl = null;
    if (keyHandler) {
      window.removeEventListener('keydown', keyHandler);
      keyHandler = null;
    }
    if (resizeHandler) {
      window.removeEventListener('resize', resizeHandler);
      resizeHandler = null;
    }
  }

  function positionStep(): void {
    if (!active || !spotlightEl || !popoverEl) return;
    const step = steps[currentIndex];
    if (!step) return;
    const target = document.querySelector<HTMLElement>(step.targetSelector);
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const popW = Math.min(360, vw - 24);

    if (target) {
      const r = target.getBoundingClientRect();
      // Keep chart spotlight inset so it frames cleanly without pushing off-screen
      const isLarge = r.height > vh * 0.55;
      const top = isLarge ? r.top + 12 : Math.max(4, r.top - 4);
      const left = isLarge ? r.left + 12 : Math.max(4, r.left - 4);
      const width = isLarge ? Math.max(80, r.width - 24) : Math.min(vw - 8, r.width + 8);
      const height = isLarge ? Math.max(80, r.height - 24) : Math.min(vh - 8, r.height + 8);

      spotlightEl.style.display = 'block';
      spotlightEl.style.top = `${top}px`;
      spotlightEl.style.left = `${left}px`;
      spotlightEl.style.width = `${width}px`;
      spotlightEl.style.height = `${height}px`;

      // Smart non-obscuring placement: mobile bottom sheet or opposite side of target
      if (vw < 680 || isLarge) {
        popoverEl.style.left = `${Math.max(12, Math.round((vw - popW) / 2))}px`;
        popoverEl.style.top = 'auto';
        popoverEl.style.bottom = '16px';
      } else {
        popoverEl.style.bottom = 'auto';
        const spaceBelow = vh - (top + height);
        const popTop = spaceBelow > 240 ? top + height + 12 : Math.max(12, top - 230);
        const popLeft = Math.max(12, Math.min(vw - popW - 12, left));
        popoverEl.style.top = `${popTop}px`;
        popoverEl.style.left = `${popLeft}px`;
      }
    } else {
      spotlightEl.style.display = 'none';
      popoverEl.style.left = `${Math.max(12, Math.round((vw - popW) / 2))}px`;
      popoverEl.style.top = 'auto';
      popoverEl.style.bottom = '20px';
    }
  }

  function renderStep(): void {
    const step = steps[currentIndex];
    if (!step || !popoverEl) return;
    step.onEnter?.();

    const isFirst = currentIndex === 0;
    const isLast = currentIndex === steps.length - 1;
    const pct = Math.round(((currentIndex + 1) / steps.length) * 100);

    popoverEl.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;font-size:11px;color:var(--apex-text-secondary);">
        <span style="font-weight:700;color:var(--apex-accent-teal);">Step ${currentIndex + 1} of ${steps.length}</span>
        <button type="button" id="apex-tour-skip" class="apex-btn">Skip</button>
      </div>
      <div style="height:3px;background:var(--apex-border);border-radius:2px;margin-bottom:10px;overflow:hidden;">
        <div style="height:100%;width:${pct}%;background:var(--apex-accent-teal);"></div>
      </div>
      <h3 style="margin:0 0 6px;font-size:15px;line-height:1.3;">${step.title}</h3>
      <p style="margin:0 0 8px;font-size:12.5px;line-height:1.5;color:var(--apex-text-secondary);">${step.body}</p>
      ${step.visualHtml ?? ''}
      ${step.actionHint ? `<p style="margin:6px 0 0;font-size:11.5px;color:var(--apex-accent-teal);"><strong>Try it:</strong> ${step.actionHint}</p>` : ''}
      <div style="display:flex;justify-content:space-between;align-items:center;margin-top:12px;gap:8px;">
        <button type="button" id="apex-tour-prev" class="apex-btn" ${isFirst ? 'disabled' : ''}>Back</button>
        <button type="button" id="apex-tour-next" class="apex-btn apex-btn-outline" style="border-color:var(--apex-accent-teal);color:var(--apex-accent-teal);font-weight:600;">
          ${isLast ? 'Finish Tour' : 'Next &rarr;'}
        </button>
      </div>
    `;

    popoverEl.querySelector('#apex-tour-skip')?.addEventListener('click', cleanup);
    popoverEl.querySelector('#apex-tour-prev')?.addEventListener('click', () => {
      if (currentIndex > 0) {
        currentIndex--;
        renderStep();
      }
    });
    popoverEl.querySelector('#apex-tour-next')?.addEventListener('click', () => {
      if (currentIndex < steps.length - 1) {
        currentIndex++;
        renderStep();
      } else {
        cleanup();
      }
    });

    requestAnimationFrame(positionStep);
  }

  return {
    start(stepIndex = 0) {
      cleanup();
      active = true;
      currentIndex = Math.max(0, Math.min(steps.length - 1, stepIndex));
      spotlightEl = document.createElement('div');
      spotlightEl.className = 'apex-tour-spotlight';
      popoverEl = document.createElement('div');
      popoverEl.className = 'apex-tour-popover';
      popoverEl.setAttribute('role', 'dialog');
      popoverEl.setAttribute('aria-label', 'Interactive chart walkthrough');
      document.body.append(spotlightEl, popoverEl);

      keyHandler = (ev: KeyboardEvent) => {
        if (!active) return;
        if (ev.key === 'Escape') cleanup();
        else if (ev.key === 'ArrowRight' && currentIndex < steps.length - 1) {
          currentIndex++;
          renderStep();
        } else if (ev.key === 'ArrowLeft' && currentIndex > 0) {
          currentIndex--;
          renderStep();
        }
      };
      resizeHandler = () => positionStep();
      window.addEventListener('keydown', keyHandler);
      window.addEventListener('resize', resizeHandler);
      renderStep();
    },
    stop: cleanup,
    isActive: () => active,
  };
}

export { ANNOTATED_CANDLE_SVG };
