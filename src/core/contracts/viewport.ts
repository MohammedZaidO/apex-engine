import type { TimeRange } from './time.ts';

export type PriceScaleMode = 'linear' | 'logarithmic' | 'percentage';

export interface LogicalRange {
  readonly fromIndex: number;
  readonly toIndex: number;
}

export interface VisibleRange extends TimeRange {
  readonly logical: LogicalRange;
}

export interface PriceBounds {
  readonly minPrice: number;
  readonly maxPrice: number;
}

export interface ViewportDimensions {
  readonly width: number;
  readonly height: number;
}

export interface ViewportState {
  readonly dimensions: ViewportDimensions;
  readonly visibleRange: VisibleRange | null;
  readonly priceBounds: PriceBounds | null;
  readonly priceScaleMode: PriceScaleMode;
  readonly autoScalePrice: boolean;
  readonly barSpacingPx: number;
}
