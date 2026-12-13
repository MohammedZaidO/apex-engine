import type {
  Candle,
  EpochMs,
  PriceBounds,
  PriceScaleMode,
  ScaleOptions,
  TimeRange,
  ViewportDimensions,
  ViewportState,
  VisibleRange,
} from './contracts/index.ts';
import { PriceScale, TimeScale } from './scales.ts';

export interface ViewportConfig {
  readonly dimensions?: ViewportDimensions;
  readonly scaleOptions?: Partial<ScaleOptions>;
  readonly initialBarSpacingPx?: number;
}

/**
 * Pure ViewportManager governing horizontal pan, cursor-anchored zoom,
 * live-edge tracking, prepend stability, and auto/manual price scaling.
 */
export class ViewportManager {
  #dimensions: ViewportDimensions;
  #barSpacingPx: number;
  #minBarSpacingPx: number;
  #maxBarSpacingPx: number;
  #defaultRightOffsetBars: number;
  #rightOffsetBars: number;
  #priceScaleMode: PriceScaleMode;
  #autoScalePrice: boolean;
  #manualPriceBounds: PriceBounds | null = null;

  constructor(config: ViewportConfig = {}) {
    this.#dimensions = config.dimensions ?? { width: 800, height: 480 };
    this.#minBarSpacingPx = config.scaleOptions?.minBarSpacingPx ?? 2;
    this.#maxBarSpacingPx = config.scaleOptions?.maxBarSpacingPx ?? 48;
    this.#defaultRightOffsetBars = config.scaleOptions?.rightOffsetBars ?? 4;
    this.#rightOffsetBars = this.#defaultRightOffsetBars;
    this.#barSpacingPx = this.#clampBarSpacing(config.initialBarSpacingPx ?? 10);
    this.#priceScaleMode = config.scaleOptions?.priceScaleMode ?? 'linear';
    this.#autoScalePrice = config.scaleOptions?.autoScalePrice ?? true;
  }

  get dimensions(): ViewportDimensions {
    return this.#dimensions;
  }

  get barSpacingPx(): number {
    return this.#barSpacingPx;
  }

  get rightOffsetBars(): number {
    return this.#rightOffsetBars;
  }

  get autoScalePrice(): boolean {
    return this.#autoScalePrice;
  }

  get priceScaleMode(): PriceScaleMode {
    return this.#priceScaleMode;
  }

  resize(width: number, height: number): void {
    this.#dimensions = {
      width: Math.max(1, Math.floor(width)),
      height: Math.max(1, Math.floor(height)),
    };
  }

  setPriceScaleMode(mode: PriceScaleMode): void {
    this.#priceScaleMode = mode;
  }

  setAutoScalePrice(enabled: boolean): void {
    this.#autoScalePrice = enabled;
    if (enabled) {
      this.#manualPriceBounds = null;
    }
  }

  setManualPriceBounds(bounds: PriceBounds): void {
    this.#autoScalePrice = false;
    this.#manualPriceBounds = bounds;
  }

  /**
   * Scales the manual price range vertically (e.g., dragging on the price axis).
   */
  zoomPriceAxis(factor: number, currentBounds: PriceBounds): void {
    if (!Number.isFinite(factor) || factor <= 0) return;
    const center = (currentBounds.minPrice + currentBounds.maxPrice) / 2;
    const halfSpan = ((currentBounds.maxPrice - currentBounds.minPrice) / 2) / factor;
    if (halfSpan <= 0 || !Number.isFinite(halfSpan)) return;
    this.#autoScalePrice = false;
    this.#manualPriceBounds = {
      minPrice: center - halfSpan,
      maxPrice: center + halfSpan,
    };
  }

  panPriceAxis(deltaPx: number, currentBounds: PriceBounds): void {
    const span = currentBounds.maxPrice - currentBounds.minPrice;
    const deltaPrice = (deltaPx / Math.max(1, this.#dimensions.height)) * span;
    this.#autoScalePrice = false;
    this.#manualPriceBounds = {
      minPrice: currentBounds.minPrice + deltaPrice,
      maxPrice: currentBounds.maxPrice + deltaPrice,
    };
  }

  /**
   * Dragging right (deltaXPx > 0) reveals older bars (increases rightOffsetBars).
   * Dragging left (deltaXPx < 0) moves toward newer bars (decreases rightOffsetBars).
   */
  panByPixels(deltaXPx: number, totalBars: number): void {
    if (totalBars === 0) return;
    const deltaBars = deltaXPx / this.#barSpacingPx;
    this.#rightOffsetBars = this.#clampRightOffset(
      this.#rightOffsetBars - deltaBars,
      totalBars,
    );
  }

  /**
   * Cursor-anchored zoom: keeps the exact fractional logical bar index under anchorXPx
   * pinned at anchorXPx before and after scaling barSpacingPx by zoomFactor (>1 zooms in).
   */
  zoomAtPixel(anchorXPx: number, zoomFactor: number, totalBars: number): void {
    if (totalBars === 0 || !Number.isFinite(zoomFactor) || zoomFactor <= 0) {
      return;
    }
    const clampedAnchorX = Math.max(0, Math.min(this.#dimensions.width, anchorXPx));
    const oldScale = this.createTimeScale(totalBars);
    const anchorIndex = oldScale.xToIndex(clampedAnchorX);

    const nextSpacing = this.#clampBarSpacing(this.#barSpacingPx * zoomFactor);
    if (nextSpacing === this.#barSpacingPx) {
      return;
    }
    this.#barSpacingPx = nextSpacing;

    // Solve: anchorIndex = (totalBars - 1 + nextRightOffset) - (width - anchorX) / nextSpacing
    const barsToRightOfAnchor = (this.#dimensions.width - clampedAnchorX) / nextSpacing;
    const nextRightEdgeIndex = anchorIndex + barsToRightOfAnchor;
    const nextRightOffset = nextRightEdgeIndex - (totalBars - 1);
    this.#rightOffsetBars = this.#clampRightOffset(nextRightOffset, totalBars);
  }

  /**
   * Preserves the exact visible bars when `prependedCount` older bars are inserted at index 0.
   * Because rightOffsetBars is anchored to (totalBars - 1), prepending older bars shifts
   * both totalBars and every existing bar's index by +prependedCount — so rightOffsetBars
   * stays unchanged and the visible bars remain pixel-identical!
   */
  onBarsPrepended(_prependedCount: number): void {
    // Anchor-relative rightOffsetBars naturally preserves the exact visible window.
  }

  /**
   * When a new live bar is appended at the right edge:
   * - If the user is following live, keep rightOffsetBars fixed so the chart auto-scrolls.
   * - If the user has panned into history, decrement rightOffsetBars by 1 so the historical
   *   bars on screen do not jump sideways while inspecting the past.
   */
  onLiveBarAppended(totalBars: number): void {
    if (!this.isAtLiveEdge()) {
      this.#rightOffsetBars = this.#clampRightOffset(this.#rightOffsetBars - 1, totalBars);
    }
  }

  isAtLiveEdge(): boolean {
    return this.#rightOffsetBars >= -0.5;
  }

  jumpToLive(): void {
    this.#rightOffsetBars = this.#defaultRightOffsetBars;
  }

  setVisibleTimeRange(
    range: TimeRange,
    findStartIndex: (fromMs: EpochMs) => number,
    findEndIndex: (toMs: EpochMs) => number,
    totalBars: number,
  ): void {
    if (totalBars === 0) return;
    const startIdx = Math.max(0, Math.min(totalBars - 1, findStartIndex(range.fromMs)));
    const endIdx = Math.max(startIdx, Math.min(totalBars - 1, findEndIndex(range.toMs)));
    const visibleBarCount = Math.max(1, endIdx - startIdx + 1);
    this.#barSpacingPx = this.#clampBarSpacing(this.#dimensions.width / visibleBarCount);
    this.#rightOffsetBars = this.#clampRightOffset(endIdx - (totalBars - 1), totalBars);
  }

  createTimeScale(totalBars: number): TimeScale {
    return new TimeScale({
      widthPx: this.#dimensions.width,
      barSpacingPx: this.#barSpacingPx,
      rightOffsetBars: this.#rightOffsetBars,
      totalBars,
    });
  }

  createPriceScale(visibleCandles: readonly Candle[]): PriceScale | null {
    const bounds = this.#autoScalePrice
      ? PriceScale.computeAutoBounds(visibleCandles)
      : this.#manualPriceBounds ?? PriceScale.computeAutoBounds(visibleCandles);
    if (!bounds) {
      return null;
    }
    const basePrice = visibleCandles.length > 0 ? visibleCandles[0]!.open : bounds.minPrice;
    return new PriceScale({
      heightPx: this.#dimensions.height,
      bounds,
      mode: this.#priceScaleMode,
      basePrice,
    });
  }

  getVisibleRange(
    totalBars: number,
    getTimestampAt: (index: number) => EpochMs | null,
  ): VisibleRange | null {
    if (totalBars === 0) {
      return null;
    }
    const timeScale = this.createTimeScale(totalBars);
    const bounds = timeScale.getVisibleBarBounds(0);
    if (!bounds) {
      return null;
    }
    const fromMs = getTimestampAt(bounds.fromIndex);
    const toMs = getTimestampAt(bounds.toIndex);
    if (fromMs === null || toMs === null) {
      return null;
    }
    return {
      fromMs,
      toMs,
      logical: {
        fromIndex: bounds.fromIndex,
        toIndex: bounds.toIndex,
      },
    };
  }

  getState(
    totalBars: number,
    visibleCandles: readonly Candle[],
    getTimestampAt: (index: number) => EpochMs | null,
  ): ViewportState {
    const priceScale = this.createPriceScale(visibleCandles);
    return {
      dimensions: this.#dimensions,
      visibleRange: this.getVisibleRange(totalBars, getTimestampAt),
      priceBounds: priceScale ? priceScale.bounds : null,
      priceScaleMode: this.#priceScaleMode,
      autoScalePrice: this.#autoScalePrice,
      barSpacingPx: this.#barSpacingPx,
    };
  }

  #clampBarSpacing(value: number): number {
    if (!Number.isFinite(value)) return this.#minBarSpacingPx;
    return Math.max(this.#minBarSpacingPx, Math.min(this.#maxBarSpacingPx, value));
  }

  #clampRightOffset(offset: number, totalBars: number): number {
    const maxVisibleBars = this.#dimensions.width / this.#barSpacingPx;
    const minOffset = -(totalBars - 1) + Math.min(2, maxVisibleBars * 0.25);
    const maxOffset = Math.max(this.#defaultRightOffsetBars, maxVisibleBars * 0.75);
    return Math.max(minOffset, Math.min(maxOffset, offset));
  }
}
