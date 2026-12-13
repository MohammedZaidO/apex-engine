import type { Candle, EpochMs, PriceBounds, PriceScaleMode } from './contracts/index.ts';

export interface AxisTick {
  readonly positionPx: number;
  readonly value: number;
  readonly label: string;
}

export interface TimeTick {
  readonly index: number;
  readonly timestampMs: EpochMs;
  readonly positionPx: number;
  readonly isMajor: boolean;
}

/**
 * Pure logical-index TimeScale mathematics.
 * Maps fractional logical bar indices to X pixel coordinates and vice versa.
 */
export class TimeScale {
  #widthPx: number;
  #barSpacingPx: number;
  #rightOffsetBars: number;
  #totalBars: number;

  constructor(params: {
    widthPx: number;
    barSpacingPx: number;
    rightOffsetBars: number;
    totalBars: number;
  }) {
    this.#widthPx = Math.max(1, params.widthPx);
    this.#barSpacingPx = Math.max(0.5, params.barSpacingPx);
    this.#rightOffsetBars = params.rightOffsetBars;
    this.#totalBars = Math.max(0, params.totalBars);
  }

  /**
   * Logical index positioned at the right edge of the plot area.
   */
  get rightEdgeIndex(): number {
    return this.#totalBars - 1 + this.#rightOffsetBars;
  }

  /**
   * Logical index positioned at the left edge of the plot area.
   */
  get leftEdgeIndex(): number {
    return this.rightEdgeIndex - this.#widthPx / this.#barSpacingPx;
  }

  indexToX(logicalIndex: number): number {
    return this.#widthPx - (this.rightEdgeIndex - logicalIndex) * this.#barSpacingPx;
  }

  xToIndex(xPx: number): number {
    return this.rightEdgeIndex - (this.#widthPx - xPx) / this.#barSpacingPx;
  }

  /**
   * Computes visible integer bar index bounds [startIndex, endIndex] inclusive,
   * with optional edge padding so candles partially intersecting the viewport still draw.
   */
  getVisibleBarBounds(paddingBars = 1): { fromIndex: number; toIndex: number } | null {
    if (this.#totalBars === 0) {
      return null;
    }
    const rawFrom = Math.floor(this.leftEdgeIndex) - paddingBars;
    const rawTo = Math.ceil(this.rightEdgeIndex) + paddingBars;
    const fromIndex = Math.max(0, Math.min(this.#totalBars - 1, rawFrom));
    const toIndex = Math.max(0, Math.min(this.#totalBars - 1, rawTo));
    if (fromIndex > toIndex) {
      return null;
    }
    return { fromIndex, toIndex };
  }

  /**
   * Computes dynamic time-axis tick positions with minimum pixel spacing so labels never overlap.
   */
  computeTimeTicks(
    getTimestampAt: (index: number) => EpochMs | null,
    minTickSpacingPx = 88,
  ): TimeTick[] {
    const bounds = this.getVisibleBarBounds(0);
    if (!bounds) {
      return [];
    }
    const barStep = Math.max(1, Math.ceil(minTickSpacingPx / this.#barSpacingPx));
    const firstAligned = Math.ceil(bounds.fromIndex / barStep) * barStep;
    const ticks: TimeTick[] = [];
    let prevDay = -1;

    for (let idx = firstAligned; idx <= bounds.toIndex; idx += barStep) {
      const ts = getTimestampAt(idx);
      if (ts === null) continue;
      const x = this.indexToX(idx);
      if (x < 0 || x > this.#widthPx) continue;
      const dayBucket = Math.floor(ts / 86_400_000);
      const isMajor = prevDay !== -1 && dayBucket !== prevDay;
      prevDay = dayBucket;
      ticks.push({ index: idx, timestampMs: ts, positionPx: x, isMajor });
    }
    return ticks;
  }
}

/**
 * Pure PriceScale mathematics supporting linear, logarithmic, and percentage modes.
 */
export class PriceScale {
  #heightPx: number;
  #minPrice: number;
  #maxPrice: number;
  #mode: PriceScaleMode;
  #basePrice: number;

  constructor(params: {
    heightPx: number;
    bounds: PriceBounds;
    mode?: PriceScaleMode;
    basePrice?: number;
  }) {
    this.#heightPx = Math.max(1, params.heightPx);
    this.#mode = params.mode ?? 'linear';

    let min = params.bounds.minPrice;
    let max = params.bounds.maxPrice;
    if (!Number.isFinite(min) || !Number.isFinite(max)) {
      min = 0;
      max = 100;
    }
    if (max <= min) {
      const pad = Math.abs(min) > 0 ? Math.abs(min) * 0.01 : 1;
      min -= pad;
      max += pad;
    }
    this.#minPrice = min;
    this.#maxPrice = max;
    this.#basePrice =
      params.basePrice !== undefined && Number.isFinite(params.basePrice) && params.basePrice !== 0
        ? params.basePrice
        : min !== 0
          ? min
          : 1;
  }

  get bounds(): PriceBounds {
    return { minPrice: this.#minPrice, maxPrice: this.#maxPrice };
  }

  get mode(): PriceScaleMode {
    return this.#mode;
  }

  priceToY(price: number): number {
    if (this.#mode === 'logarithmic' && this.#minPrice > 0 && this.#maxPrice > 0 && price > 0) {
      const logMin = Math.log(this.#minPrice);
      const logMax = Math.log(this.#maxPrice);
      const ratio = (Math.log(price) - logMin) / (logMax - logMin);
      return this.#heightPx * (1 - ratio);
    }
    const ratio = (price - this.#minPrice) / (this.#maxPrice - this.#minPrice);
    return this.#heightPx * (1 - ratio);
  }

  yToPrice(yPx: number): number {
    const ratio = 1 - yPx / this.#heightPx;
    if (this.#mode === 'logarithmic' && this.#minPrice > 0 && this.#maxPrice > 0) {
      const logMin = Math.log(this.#minPrice);
      const logMax = Math.log(this.#maxPrice);
      return Math.exp(logMin + ratio * (logMax - logMin));
    }
    return this.#minPrice + ratio * (this.#maxPrice - this.#minPrice);
  }

  formatPrice(price: number, precision = 2): string {
    if (this.#mode === 'percentage') {
      const pct = ((price - this.#basePrice) / Math.abs(this.#basePrice)) * 100;
      const sign = pct > 0 ? '+' : '';
      return `${sign}${pct.toFixed(2)}%`;
    }
    return price.toFixed(precision);
  }

  computePriceTicks(targetTickCount = 6, precision = 2): AxisTick[] {
    const count = Math.max(2, targetTickCount);
    const span = this.#maxPrice - this.#minPrice;
    const rawStep = span / count;
    const step = computeNiceStep(rawStep);
    const first = Math.ceil(this.#minPrice / step) * step;

    const ticks: AxisTick[] = [];
    for (let value = first; value <= this.#maxPrice + step * 1e-9; value += step) {
      const y = this.priceToY(value);
      if (y < 0 || y > this.#heightPx) continue;
      ticks.push({
        positionPx: y,
        value,
        label: this.formatPrice(value, precision),
      });
    }
    return ticks;
  }

  static computeAutoBounds(candles: readonly Candle[], paddingRatio = 0.08): PriceBounds | null {
    if (candles.length === 0) {
      return null;
    }
    let min = Infinity;
    let max = -Infinity;
    for (let i = 0; i < candles.length; i++) {
      const c = candles[i]!;
      if (c.low < min) min = c.low;
      if (c.high > max) max = c.high;
    }
    if (!Number.isFinite(min) || !Number.isFinite(max)) {
      return null;
    }
    const span = max - min;
    const pad = span > 0 ? span * paddingRatio : Math.max(Math.abs(min) * 0.01, 0.5);
    return {
      minPrice: min - pad,
      maxPrice: max + pad,
    };
  }
}

export function computeNiceStep(rawStep: number): number {
  if (!Number.isFinite(rawStep) || rawStep <= 0) {
    return 1;
  }
  const exponent = Math.floor(Math.log10(rawStep));
  const fraction = rawStep / Math.pow(10, exponent);
  let niceFraction: number;
  if (fraction <= 1) niceFraction = 1;
  else if (fraction <= 2) niceFraction = 2;
  else if (fraction <= 2.5) niceFraction = 2.5;
  else if (fraction <= 5) niceFraction = 5;
  else niceFraction = 10;
  return niceFraction * Math.pow(10, exponent);
}
