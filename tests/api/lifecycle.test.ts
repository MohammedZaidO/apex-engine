import { describe, expect, it, vi } from 'vitest';
import { createChart } from '../../src/api/create-chart.ts';
import { SYNTHETIC_INSTRUMENTS, generateSyntheticHistory } from '../../src/feeds/synthetic-feed.ts';

function createMockCanvasContext(): Record<string, unknown> {
  return {
    setTransform: vi.fn(),
    clearRect: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    stroke: vi.fn(),
    fill: vi.fn(),
    fillText: vi.fn(),
    setLineDash: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    rect: vi.fn(),
    clip: vi.fn(),
    measureText: vi.fn(() => ({ width: 40 })),
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
  };
}

function createFakeElement(tag = 'div'): HTMLElement {
  const children: FakeElement[] = [];
  const attrs = new Map<string, string>();
  const listeners = new Map<string, Set<EventListenerOrEventListenerObject>>();

  const el: FakeElement = {
    tagName: tag.toUpperCase(),
    style: {} as CSSStyleDeclaration,
    width: 800,
    height: 450,
    tabIndex: -1,
    children,
    parentNode: null,
    getBoundingClientRect: () => ({
      left: 0,
      top: 0,
      right: 800,
      bottom: 450,
      width: 800,
      height: 450,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }),
    setAttribute: (k: string, v: string) => {
      attrs.set(k, v);
    },
    getAttribute: (k: string) => attrs.get(k) ?? null,
    getAttributeNames: () => [...attrs.keys()],
    appendChild: (child: FakeElement) => {
      child.parentNode = el;
      children.push(child);
      return child;
    },
    removeChild: (child: FakeElement) => {
      const idx = children.indexOf(child);
      if (idx >= 0) children.splice(idx, 1);
      child.parentNode = null;
      return child;
    },
    remove: () => {
      if (el.parentNode) {
        const idx = el.parentNode.children.indexOf(el);
        if (idx >= 0) el.parentNode.children.splice(idx, 1);
        el.parentNode = null;
      }
    },
    addEventListener: (
      type: string,
      fn: EventListenerOrEventListenerObject,
      opts?: boolean | AddEventListenerOptions,
    ) => {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(fn);
      if (typeof opts === 'object' && opts?.signal) {
        opts.signal.addEventListener('abort', () => {
          set?.delete(fn);
        });
      }
    },
    removeEventListener: (type: string, fn: EventListenerOrEventListenerObject) => {
      listeners.get(type)?.delete(fn);
    },
    getContext: (kind: string) => (kind === '2d' ? createMockCanvasContext() : null),
    setPointerCapture: vi.fn(),
    releasePointerCapture: vi.fn(),
    hasPointerCapture: vi.fn(() => false),
    _listeners: listeners,
  };
  return el as unknown as HTMLElement;
}

interface FakeElement {
  tagName: string;
  style: CSSStyleDeclaration;
  width: number;
  height: number;
  tabIndex: number;
  children: FakeElement[];
  parentNode: FakeElement | null;
  getBoundingClientRect: () => DOMRect;
  setAttribute: (k: string, v: string) => void;
  getAttribute: (k: string) => string | null;
  getAttributeNames: () => string[];
  appendChild: (child: FakeElement) => FakeElement;
  removeChild: (child: FakeElement) => FakeElement;
  remove: () => void;
  addEventListener: (
    type: string,
    fn: EventListenerOrEventListenerObject,
    opts?: boolean | AddEventListenerOptions,
  ) => void;
  removeEventListener: (type: string, fn: EventListenerOrEventListenerObject) => void;
  getContext: (kind: string) => Record<string, unknown> | null;
  setPointerCapture: () => void;
  releasePointerCapture: () => void;
  hasPointerCapture: () => boolean;
  _listeners: Map<string, Set<EventListenerOrEventListenerObject>>;
}

function installDomGlobals(): () => void {
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevRO = globalThis.ResizeObserver;
  const prevRAF = globalThis.requestAnimationFrame;
  const prevCAF = globalThis.cancelAnimationFrame;

  let rafId = 1;
  (globalThis as unknown as Record<string, unknown>).document = {
    createElement: (tag: string) => createFakeElement(tag),
  };
  (globalThis as unknown as Record<string, unknown>).window = {
    devicePixelRatio: 2,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  };
  (globalThis as unknown as Record<string, unknown>).ResizeObserver = class {
    observe = vi.fn();
    disconnect = vi.fn();
  };
  (globalThis as unknown as Record<string, unknown>).requestAnimationFrame = () => rafId++;
  (globalThis as unknown as Record<string, unknown>).cancelAnimationFrame = vi.fn();

  return () => {
    (globalThis as unknown as Record<string, unknown>).document = prevDoc;
    (globalThis as unknown as Record<string, unknown>).window = prevWin;
    (globalThis as unknown as Record<string, unknown>).ResizeObserver = prevRO;
    (globalThis as unknown as Record<string, unknown>).requestAnimationFrame = prevRAF;
    (globalThis as unknown as Record<string, unknown>).cancelAnimationFrame = prevCAF;
  };
}

describe('createChart lifecycle, encapsulation & multi-instance isolation', () => {
  it('supports 50 repeated create/destroy cycles cleanly with zero DOM leaks and idempotent destroy()', () => {
    const restore = installDomGlobals();
    try {
      const container = createFakeElement('div') as unknown as FakeElement;
      const inst = SYNTHETIC_INSTRUMENTS[0]!;
      const bars = generateSyntheticHistory({
        instrument: inst,
        timeframe: '1m',
        barCount: 60,
        endTimestampMs: 1_735_693_200_000,
      });

      for (let i = 0; i < 50; i++) {
        const chart = createChart(container as unknown as HTMLElement, { timeframe: '1m' });
        chart.setSeries(inst.descriptor);
        chart.setHistory(bars);
        expect(container.children.length).toBe(1);
        chart.destroy();
        chart.destroy(); // Idempotent
        expect(container.children.length).toBe(0);
      }

      // No global leakage
      const globals = Object.keys(globalThis as unknown as Record<string, unknown>);
      expect(globals.some((k) => k.toLowerCase().includes('apex'))).toBe(false);
    } finally {
      restore();
    }
  });

  it('keeps two independent chart instances completely isolated', () => {
    const restore = installDomGlobals();
    try {
      const c1 = createFakeElement('div');
      const c2 = createFakeElement('div');
      const btc = SYNTHETIC_INSTRUMENTS[0]!;
      const eur = SYNTHETIC_INSTRUMENTS[2]!;

      const chart1 = createChart(c1, { timeframe: '1m' });
      const chart2 = createChart(c2, { timeframe: '5m' });

      const btcBars = generateSyntheticHistory({
        instrument: btc,
        timeframe: '1m',
        barCount: 40,
        endTimestampMs: 1_735_693_200_000,
      });
      const eurBars = generateSyntheticHistory({
        instrument: eur,
        timeframe: '5m',
        barCount: 30,
        endTimestampMs: 1_735_693_200_000,
      });

      chart1.setSeries(btc.descriptor);
      chart1.setHistory(btcBars);
      chart2.setSeries(eur.descriptor);
      chart2.setHistory(eurBars);

      expect(chart1.getDataQuality().summary.observedBarCount).toBe(40);
      expect(chart2.getDataQuality().summary.observedBarCount).toBe(30);
      expect(
        chart1.getRangeAnalysis({
          fromMs: btcBars[0]!.timestampMs,
          toMs: btcBars[btcBars.length - 1]!.timestampMs,
        }).symbol,
      ).toBe('BTC/USD');
      expect(
        chart2.getRangeAnalysis({
          fromMs: eurBars[0]!.timestampMs,
          toMs: eurBars[eurBars.length - 1]!.timestampMs,
        }).symbol,
      ).toBe('EUR/USD');

      // Destroying chart1 must not affect chart2
      chart1.destroy();
      expect(chart2.getDataQuality().summary.observedBarCount).toBe(30);
      chart2.destroy();
    } finally {
      restore();
    }
  });

  it('rejects symbol-mismatched ticks and resets integrity/selection state on setSeries()', () => {
    const restore = installDomGlobals();
    try {
      const c = createFakeElement('div');
      const btc = SYNTHETIC_INSTRUMENTS[0]!;
      const aapl = SYNTHETIC_INSTRUMENTS[1]!;
      const chart = createChart(c, { timeframe: '1m' });
      const btcBars = generateSyntheticHistory({
        instrument: btc,
        timeframe: '1m',
        barCount: 30,
        endTimestampMs: 1_735_693_200_000,
      });

      chart.setSeries(btc.descriptor);
      chart.setHistory(btcBars);
      chart.setSelectedRange({
        fromMs: btcBars[0]!.timestampMs,
        toMs: btcBars[10]!.timestampMs,
      });

      // Push an AAPL tick into a BTC/USD chart -> MUST be rejected!
      const bad = chart.pushUpdate({
        kind: 'tick',
        symbol: 'AAPL',
        timestampMs: btcBars[29]!.timestampMs + 5_000,
        price: 228,
        sequenceId: 'wrong-sym',
      });
      expect(bad.status).toBe('rejected');
      expect(chart.getDataQuality().summary.invalidPayloadCount).toBe(1);

      // Switching series to AAPL must clear old integrity counters and old selectedRange
      chart.setSeries(aapl.descriptor);
      expect(chart.getDataQuality().summary.invalidPayloadCount).toBe(0);
      expect(chart.getSelectedRange()).toBeNull();
      chart.destroy();
    } finally {
      restore();
    }
  });
});
