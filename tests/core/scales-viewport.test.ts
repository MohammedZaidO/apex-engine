import { describe, expect, it } from 'vitest';
import { PriceScale, TimeScale, ViewportManager } from '../../src/core/index.ts';

describe('TimeScale & PriceScale — Coordinate & Inverse Mapping', () => {
  it('round-trips indexToX and xToIndex accurately', () => {
    const scale = new TimeScale({
      widthPx: 1000,
      barSpacingPx: 10,
      rightOffsetBars: 4,
      totalBars: 200,
    });
    for (const idx of [100, 150.5, 199]) {
      const x = scale.indexToX(idx);
      expect(scale.xToIndex(x)).toBeCloseTo(idx, 8);
    }
  });

  it('round-trips priceToY and yToPrice in linear and logarithmic modes', () => {
    const linear = new PriceScale({
      heightPx: 400,
      bounds: { minPrice: 100, maxPrice: 200 },
      mode: 'linear',
    });
    expect(linear.priceToY(200)).toBeCloseTo(0, 8);
    expect(linear.priceToY(100)).toBeCloseTo(400, 8);
    expect(linear.yToPrice(linear.priceToY(142.75))).toBeCloseTo(142.75, 8);

    const log = new PriceScale({
      heightPx: 400,
      bounds: { minPrice: 10, maxPrice: 1000 },
      mode: 'logarithmic',
    });
    // Geometric mean (100) sits at exact vertical midpoint in log scale
    expect(log.priceToY(100)).toBeCloseTo(200, 6);
    expect(log.yToPrice(log.priceToY(250))).toBeCloseTo(250, 6);
  });

  it('formats percentage scale relative to basePrice and computes nice ticks', () => {
    const pct = new PriceScale({
      heightPx: 300,
      bounds: { minPrice: 90, maxPrice: 110 },
      mode: 'percentage',
      basePrice: 100,
    });
    expect(pct.formatPrice(105)).toBe('+5.00%');
    expect(pct.formatPrice(95)).toBe('-5.00%');
    expect(pct.computePriceTicks(5).length).toBeGreaterThanOrEqual(3);
  });
});

describe('ViewportManager — Cursor-Anchored Zoom, Pan, Prepend & Live Edge', () => {
  it('keeps the exact logical bar under the cursor pinned during zoom', () => {
    const vp = new ViewportManager({
      dimensions: { width: 800, height: 400 },
      initialBarSpacingPx: 10,
    });
    const totalBars = 500;
    const anchorX = 312;

    const beforeIndex = vp.createTimeScale(totalBars).xToIndex(anchorX);
    vp.zoomAtPixel(anchorX, 1.5, totalBars);
    const afterIndex = vp.createTimeScale(totalBars).xToIndex(anchorX);

    expect(afterIndex).toBeCloseTo(beforeIndex, 6);

    vp.zoomAtPixel(anchorX, 0.5, totalBars);
    const afterZoomOutIndex = vp.createTimeScale(totalBars).xToIndex(anchorX);
    expect(afterZoomOutIndex).toBeCloseTo(beforeIndex, 6);
  });

  it('preserves the exact visible timestamps when older bars are prepended', () => {
    const vp = new ViewportManager({
      dimensions: { width: 500, height: 300 },
      initialBarSpacingPx: 10,
    });
    // 100 bars with timestamps 100*60_000 .. 199*60_000
    const beforeRange = vp.getVisibleRange(100, (idx) => (100 + idx) * 60_000)!;

    // Prepend 50 older bars (timestamps 50*60_000 .. 99*60_000) -> totalBars = 150
    vp.onBarsPrepended(50);
    const afterRange = vp.getVisibleRange(150, (idx) => (50 + idx) * 60_000)!;

    expect(afterRange.fromMs).toBe(beforeRange.fromMs);
    expect(afterRange.toMs).toBe(beforeRange.toMs);
  });

  it('tracks live edge and keeps historical view stationary when panned back', () => {
    const vp = new ViewportManager({
      dimensions: { width: 500, height: 300 },
      initialBarSpacingPx: 10,
    });
    expect(vp.isAtLiveEdge()).toBe(true);

    // Pan right (+200px = 20 bars into history)
    vp.panByPixels(200, 200);
    expect(vp.isAtLiveEdge()).toBe(false);
    const beforeRange = vp.getVisibleRange(200, (idx) => idx * 60_000)!;

    // A new live bar arrives (totalBars becomes 201)
    vp.onLiveBarAppended(201);
    const afterRange = vp.getVisibleRange(201, (idx) => idx * 60_000)!;
    expect(afterRange.fromMs).toBe(beforeRange.fromMs);
    expect(afterRange.toMs).toBe(beforeRange.toMs);

    vp.jumpToLive();
    expect(vp.isAtLiveEdge()).toBe(true);
  });
});
