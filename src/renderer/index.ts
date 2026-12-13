import type { ChartOptions, ViewportDimensions } from '../core/index.ts';

/**
 * Browser Canvas 2D renderer contract.
 * Implemented in Batch 2; strictly separated from src/core/.
 */
export interface ChartRenderer {
  resize(dimensions: ViewportDimensions, devicePixelRatio: number): void;
  markDirty(): void;
  destroy(): void;
}

export interface RendererFactoryOptions {
  readonly container: HTMLElement;
  readonly options: ChartOptions;
}
