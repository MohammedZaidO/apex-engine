import type { Timeframe } from './time.ts';
import type { PriceScaleMode } from './viewport.ts';

export type SeriesRenderMode = 'candlestick' | 'line';

export type OutOfOrderPolicy = 'quarantine' | 'upsert_if_missing';

export interface ThemeOptions {
  readonly background: string;
  readonly gridColor: string;
  readonly textPrimary: string;
  readonly textSecondary: string;
  readonly bullColor: string;
  readonly bearColor: string;
  readonly accentColor: string;
  readonly warningColor: string;
}

export interface ScaleOptions {
  readonly priceScaleMode: PriceScaleMode;
  readonly autoScalePrice: boolean;
  readonly minBarSpacingPx: number;
  readonly maxBarSpacingPx: number;
  readonly rightOffsetBars: number;
}

export interface IntegrityOptions {
  readonly enabled: boolean;
  readonly staleThresholdMs: number;
  readonly outOfOrderPolicy: OutOfOrderPolicy;
  readonly maxQualityEvents: number;
}

export interface ChartOptions {
  readonly timeframe: Timeframe;
  readonly renderMode: SeriesRenderMode;
  readonly theme: ThemeOptions;
  readonly scale: ScaleOptions;
  readonly integrity: IntegrityOptions;
}

export const DEFAULT_CHART_OPTIONS: ChartOptions = {
  timeframe: '1m',
  renderMode: 'candlestick',
  theme: {
    background: '#0B0E11',
    gridColor: '#171D26',
    textPrimary: '#E6EDF3',
    textSecondary: '#8B949E',
    bullColor: '#10B981',
    bearColor: '#EF4444',
    accentColor: '#2DD4BF',
    warningColor: '#F59E0B',
  },
  scale: {
    priceScaleMode: 'linear',
    autoScalePrice: true,
    minBarSpacingPx: 2,
    maxBarSpacingPx: 48,
    rightOffsetBars: 4,
  },
  integrity: {
    enabled: true,
    staleThresholdMs: 5_000,
    outOfOrderPolicy: 'quarantine',
    maxQualityEvents: 500,
  },
};
