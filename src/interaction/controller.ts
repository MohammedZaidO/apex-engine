import { PLOT_PADDING_TOP_PX, PRICE_AXIS_WIDTH_PX, TIME_AXIS_HEIGHT_PX } from '../renderer/index.ts';

export interface InteractionCallbacks {
  readonly onPan: (deltaXPx: number) => void;
  readonly onZoom: (anchorXPx: number, zoomFactor: number) => void;
  readonly onPriceAxisZoom: (factor: number) => void;
  readonly onPriceAxisReset: () => void;
  readonly onCrosshairMove: (x: number, y: number) => void;
  readonly onCrosshairLeave: () => void;
  readonly onRangeDragStart: (x: number) => void;
  readonly onRangeDragMove: (x: number) => void;
  readonly onRangeDragEnd: (x: number) => void;
  readonly onClearRange: () => void;
  readonly onJumpToLive: () => void;
  readonly isRangeModeActive: () => boolean;
}

interface ActivePointer {
  x: number;
  y: number;
}

/**
 * Unified pointer, mouse-wheel, two-finger touch pinch/pan, and keyboard controller.
 * Uses AbortController so destroy() guarantees 100% listener cleanup.
 */
export class ChartInteractionController {
  #element: HTMLElement | null = null;
  #abort: AbortController | null = null;
  #callbacks: InteractionCallbacks;

  #pointers = new Map<number, ActivePointer>();
  #dragMode: 'none' | 'pan' | 'price-axis' | 'range' = 'none';
  #lastX = 0;
  #lastY = 0;
  #lastPinchDist: number | null = null;

  constructor(callbacks: InteractionCallbacks) {
    this.#callbacks = callbacks;
  }

  attach(element: HTMLElement): void {
    this.destroy();
    this.#element = element;
    this.#abort = new AbortController();
    const { signal } = this.#abort;

    element.addEventListener('pointerdown', this.#onPointerDown, { signal });
    element.addEventListener('pointermove', this.#onPointerMove, { signal });
    element.addEventListener('pointerup', this.#onPointerUp, { signal });
    element.addEventListener('pointercancel', this.#onPointerUp, { signal });
    element.addEventListener('pointerleave', this.#onPointerLeave, { signal });
    element.addEventListener('wheel', this.#onWheel, { signal, passive: false });
    element.addEventListener('dblclick', this.#onDoubleClick, { signal });
    element.addEventListener('keydown', this.#onKeyDown, { signal });
  }

  destroy(): void {
    if (this.#abort) {
      this.#abort.abort();
      this.#abort = null;
    }
    this.#pointers.clear();
    this.#dragMode = 'none';
    this.#lastPinchDist = null;
    this.#element = null;
  }

  #localCoords(ev: { clientX: number; clientY: number }): { x: number; y: number; plotW: number; plotH: number } {
    const rect = this.#element!.getBoundingClientRect();
    return {
      x: ev.clientX - rect.left,
      y: ev.clientY - rect.top,
      plotW: Math.max(1, rect.width - PRICE_AXIS_WIDTH_PX),
      plotH: Math.max(1, rect.height - TIME_AXIS_HEIGHT_PX - PLOT_PADDING_TOP_PX),
    };
  }

  #onPointerDown = (ev: PointerEvent): void => {
    if (!this.#element) return;
    if (ev.pointerType === 'mouse' && ev.button !== 0) return;

    this.#element.focus({ preventScroll: true });
    try {
      this.#element.setPointerCapture(ev.pointerId);
    } catch {
      // ignore if capture unsupported in headless test environments
    }

    const { x, y, plotW } = this.#localCoords(ev);
    this.#pointers.set(ev.pointerId, { x, y });

    if (this.#pointers.size === 2) {
      // Transition to two-finger pinch zoom
      this.#dragMode = 'none';
      const pts = Array.from(this.#pointers.values());
      this.#lastPinchDist = Math.hypot(pts[1]!.x - pts[0]!.x, pts[1]!.y - pts[0]!.y);
      return;
    }

    this.#lastX = x;
    this.#lastY = y;

    if (x > plotW) {
      this.#dragMode = 'price-axis';
      this.#element.style.cursor = 'ns-resize';
      return;
    }

    if (ev.shiftKey || this.#callbacks.isRangeModeActive()) {
      this.#dragMode = 'range';
      this.#element.style.cursor = 'crosshair';
      this.#callbacks.onRangeDragStart(x);
      return;
    }

    this.#dragMode = 'pan';
    this.#element.style.cursor = 'grabbing';
  };

  #onPointerMove = (ev: PointerEvent): void => {
    if (!this.#element) return;
    const { x, y, plotW } = this.#localCoords(ev);

    if (this.#pointers.has(ev.pointerId)) {
      this.#pointers.set(ev.pointerId, { x, y });
    }

    // Two-finger pinch zoom
    if (this.#pointers.size === 2) {
      const pts = Array.from(this.#pointers.values());
      const dist = Math.hypot(pts[1]!.x - pts[0]!.x, pts[1]!.y - pts[0]!.y);
      const midX = (pts[0]!.x + pts[1]!.x) / 2;
      if (this.#lastPinchDist !== null && this.#lastPinchDist > 4 && dist > 4) {
        const factor = dist / this.#lastPinchDist;
        this.#callbacks.onZoom(midX, factor);
      }
      this.#lastPinchDist = dist;
      return;
    }

    if (this.#dragMode === 'pan') {
      const dx = x - this.#lastX;
      this.#lastX = x;
      this.#lastY = y;
      if (dx !== 0) {
        this.#callbacks.onPan(dx);
      }
      this.#callbacks.onCrosshairMove(x, y);
      return;
    }

    if (this.#dragMode === 'price-axis') {
      const dy = y - this.#lastY;
      this.#lastY = y;
      if (dy !== 0) {
        const factor = Math.exp(-dy * 0.008);
        this.#callbacks.onPriceAxisZoom(factor);
      }
      return;
    }

    if (this.#dragMode === 'range') {
      this.#callbacks.onRangeDragMove(Math.max(0, Math.min(plotW, x)));
      this.#callbacks.onCrosshairMove(x, y);
      return;
    }

    // Hover state
    this.#element.style.cursor =
      x > plotW ? 'ns-resize' : this.#callbacks.isRangeModeActive() ? 'crosshair' : 'crosshair';
    this.#callbacks.onCrosshairMove(x, y);
  };

  #onPointerUp = (ev: PointerEvent): void => {
    if (!this.#element) return;
    const { x, plotW } = this.#localCoords(ev);

    if (this.#dragMode === 'range') {
      this.#callbacks.onRangeDragEnd(Math.max(0, Math.min(plotW, x)));
    }

    this.#pointers.delete(ev.pointerId);
    if (this.#pointers.size < 2) {
      this.#lastPinchDist = null;
    }
    if (this.#pointers.size === 0) {
      this.#dragMode = 'none';
      this.#element.style.cursor = 'crosshair';
    }
  };

  #onPointerLeave = (): void => {
    if (this.#dragMode === 'none') {
      this.#callbacks.onCrosshairLeave();
    }
  };

  #onWheel = (ev: WheelEvent): void => {
    if (!this.#element) return;
    ev.preventDefault();
    const { x, plotW } = this.#localCoords(ev);

    // Horizontal trackpad pan when shift or deltaX dominates
    if (Math.abs(ev.deltaX) > Math.abs(ev.deltaY) && Math.abs(ev.deltaX) > 0) {
      this.#callbacks.onPan(-ev.deltaX);
      return;
    }

    const clampedX = Math.max(0, Math.min(plotW, x));
    const zoomFactor = ev.deltaY < 0 ? 1.14 : 1 / 1.14;
    this.#callbacks.onZoom(clampedX, zoomFactor);
  };

  #onDoubleClick = (ev: MouseEvent): void => {
    if (!this.#element) return;
    const { x, plotW } = this.#localCoords(ev);
    if (x > plotW) {
      this.#callbacks.onPriceAxisReset();
    }
  };

  #onKeyDown = (ev: KeyboardEvent): void => {
    if (!this.#element) return;
    const plotW = Math.max(1, this.#element.clientWidth - PRICE_AXIS_WIDTH_PX);
    switch (ev.key) {
      case 'ArrowLeft':
        ev.preventDefault();
        this.#callbacks.onPan(48);
        break;
      case 'ArrowRight':
        ev.preventDefault();
        this.#callbacks.onPan(-48);
        break;
      case '+':
      case '=':
        ev.preventDefault();
        this.#callbacks.onZoom(plotW / 2, 1.2);
        break;
      case '-':
      case '_':
        ev.preventDefault();
        this.#callbacks.onZoom(plotW / 2, 1 / 1.2);
        break;
      case 'End':
        ev.preventDefault();
        this.#callbacks.onJumpToLive();
        break;
      case 'Escape':
        ev.preventDefault();
        this.#callbacks.onClearRange();
        break;
      default:
        break;
    }
  };
}
