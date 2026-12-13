import type { EpochMs, TimeRange, Timeframe } from './time.ts';

export const RANGE_ANALYSIS_SCHEMA_VERSION = '1.0.0' as const;

export type RangeQualityWarningCode =
  | 'EMPTY_RANGE'
  | 'LOW_SAMPLE_SIZE'
  | 'CONFIRMED_MISSING_INTERVALS'
  | 'UNKNOWN_COVERAGE_GAPS'
  | 'HISTORICAL_CORRECTIONS_PRESENT'
  | 'STALE_FEED'
  | 'VOLUME_UNAVAILABLE';

export interface RangeAnalysisMethodology {
  readonly returnBasis: 'first_open_to_last_close';
  readonly volatilityBasis: 'sample_stddev_log_returns_per_bar_unannualized';
  readonly drawdownBasis: 'peak_high_to_trough_low_within_range';
  readonly coverageBasis: 'observed_bars_over_expected_bars';
}

export interface RangeAnalysisUnits {
  readonly price: string;
  readonly returnPct: 'percent';
  readonly maxDrawdownPct: 'percent';
  readonly realizedVolatilityPct: 'percent_per_bar';
  readonly timestamps: 'utc_epoch_ms';
}

export interface RangeAnalysisMetrics {
  readonly observationCount: number;
  readonly expectedObservationCount: number | null;
  readonly coverageRatio: number | null;
  readonly startOpen: number | null;
  readonly endClose: number | null;
  readonly returnAbsolute: number | null;
  readonly returnPct: number | null;
  readonly highPrice: number | null;
  readonly highPriceMs: EpochMs | null;
  readonly lowPrice: number | null;
  readonly lowPriceMs: EpochMs | null;
  readonly priceRangeAbsolute: number | null;
  readonly priceRangePct: number | null;
  readonly maxDrawdownPct: number | null;
  readonly maxDrawdownPeakMs: EpochMs | null;
  readonly maxDrawdownPeakPrice: number | null;
  readonly maxDrawdownTroughMs: EpochMs | null;
  readonly maxDrawdownTroughPrice: number | null;
  readonly realizedVolatilityPct: number | null;
  readonly totalVolume: number | null;
}

/**
 * Deterministic, versioned JSON analytical output shared by the
 * Intelligent Range Inspector UI and external AI agents.
 * Contains strictly descriptive metrics and quality warnings — never predictions or advice.
 */
export interface RangeAnalysisResult {
  readonly schemaVersion: typeof RANGE_ANALYSIS_SCHEMA_VERSION;
  readonly generatedAtMs: EpochMs;
  readonly symbol: string;
  readonly timeframe: Timeframe;
  readonly requestedRange: TimeRange;
  readonly effectiveRange: TimeRange | null;
  readonly units: RangeAnalysisUnits;
  readonly methodology: RangeAnalysisMethodology;
  readonly metrics: RangeAnalysisMetrics;
  readonly qualityWarnings: readonly RangeQualityWarningCode[];
}

export type RangeComparisonWarningCode =
  | 'EMPTY_RANGE_A'
  | 'EMPTY_RANGE_B'
  | 'TIMEFRAME_MISMATCH'
  | 'SYMBOL_MISMATCH'
  | 'DURATION_MISMATCH'
  | 'INCOMPLETE_COVERAGE_A'
  | 'INCOMPLETE_COVERAGE_B'
  | 'INTEGRITY_WARNINGS_PRESENT';

export interface RangeComparisonDeltas {
  /** B minus A in percentage points (pp). */
  readonly returnDiffPp: number | null;
  /** B minus A in quote-price absolute units. */
  readonly returnAbsoluteDiff: number | null;
  /** B minus A in percentage points (pp); positive means B had a shallower drawdown. */
  readonly maxDrawdownDiffPp: number | null;
  /** B minus A in percentage points per bar (pp). */
  readonly realizedVolatilityDiffPp: number | null;
  /** B minus A in percentage points (pp). */
  readonly priceRangeDiffPp: number | null;
  readonly observationCountDiff: number;
  /** B minus A in coverage ratio units (e.g. -0.05 = -5pp coverage). */
  readonly coverageRatioDiff: number | null;
  /** Normalized ending index (base 100 at startOpen) for A and B. */
  readonly normalizedEndA: number | null;
  readonly normalizedEndB: number | null;
}

export interface RangeComparisonResult {
  readonly schemaVersion: typeof RANGE_ANALYSIS_SCHEMA_VERSION;
  readonly generatedAtMs: EpochMs;
  readonly rangeA: RangeAnalysisResult;
  readonly rangeB: RangeAnalysisResult;
  readonly deltas: RangeComparisonDeltas;
  readonly units: {
    readonly diffPctPoints: 'percentage_points';
    readonly normalizedBase: 100;
    readonly timestamps: 'utc_epoch_ms';
  };
  readonly compatibilityWarnings: readonly RangeComparisonWarningCode[];
}
