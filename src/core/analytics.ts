import type {
  Candle,
  DataQualityReport,
  EpochMs,
  RangeAnalysisResult,
  RangeComparisonResult,
  RangeComparisonWarningCode,
  RangeQualityWarningCode,
  SeriesDescriptor,
  TimeRange,
  Timeframe,
} from './contracts/index.ts';
import { RANGE_ANALYSIS_SCHEMA_VERSION, TIMEFRAME_MS } from './contracts/index.ts';

export interface AnalyzeRangeInput {
  readonly candles: readonly Candle[];
  readonly descriptor: SeriesDescriptor;
  readonly timeframe: Timeframe;
  readonly requestedRange: TimeRange;
  readonly qualityReport: DataQualityReport;
  readonly nowMs: EpochMs;
}

const METHODOLOGY = {
  returnBasis: 'first_open_to_last_close',
  volatilityBasis: 'sample_stddev_log_returns_per_bar_unannualized',
  drawdownBasis: 'peak_high_to_trough_low_within_range',
  coverageBasis: 'observed_bars_over_expected_bars',
} as const;

/**
 * Pure deterministic analytical engine powering both the Intelligent Range Inspector UI
 * and the versioned JSON contract for AI agents. Zero predictions or trading advice.
 */
export function analyzeRange(input: AnalyzeRangeInput): RangeAnalysisResult {
  const { candles, descriptor, timeframe, requestedRange, qualityReport, nowMs } = input;
  const warnings: RangeQualityWarningCode[] = [];

  if (qualityReport.connectionState === 'stale') {
    warnings.push('STALE_FEED');
  }
  if (qualityReport.summary.confirmedMissingBarCount > 0) {
    warnings.push('CONFIRMED_MISSING_INTERVALS');
  }
  if (qualityReport.summary.unknownCoverageBarCount > 0) {
    warnings.push('UNKNOWN_COVERAGE_GAPS');
  }
  if (qualityReport.summary.correctionCount > 0) {
    warnings.push('HISTORICAL_CORRECTIONS_PRESENT');
  }

  const units = {
    price: descriptor.currency ?? 'quote_units',
    returnPct: 'percent' as const,
    maxDrawdownPct: 'percent' as const,
    realizedVolatilityPct: 'percent_per_bar' as const,
    timestamps: 'utc_epoch_ms' as const,
  };

  if (candles.length === 0) {
    warnings.push('EMPTY_RANGE');
    return {
      schemaVersion: RANGE_ANALYSIS_SCHEMA_VERSION,
      generatedAtMs: nowMs,
      symbol: descriptor.symbol,
      timeframe,
      requestedRange,
      effectiveRange: null,
      units,
      methodology: METHODOLOGY,
      metrics: {
        observationCount: 0,
        expectedObservationCount: qualityReport.summary.expectedBarCount,
        coverageRatio: qualityReport.summary.coverageRatio,
        startOpen: null,
        endClose: null,
        returnAbsolute: null,
        returnPct: null,
        highPrice: null,
        highPriceMs: null,
        lowPrice: null,
        lowPriceMs: null,
        priceRangeAbsolute: null,
        priceRangePct: null,
        maxDrawdownPct: null,
        maxDrawdownPeakMs: null,
        maxDrawdownPeakPrice: null,
        maxDrawdownTroughMs: null,
        maxDrawdownTroughPrice: null,
        realizedVolatilityPct: null,
        totalVolume: null,
      },
      qualityWarnings: warnings,
    };
  }

  if (candles.length < 3) {
    warnings.push('LOW_SAMPLE_SIZE');
  }

  const first = candles[0]!;
  const last = candles[candles.length - 1]!;
  const startOpen = first.open;
  const endClose = last.close;
  const returnAbsolute = endClose - startOpen;
  const returnPct = startOpen !== 0 ? (returnAbsolute / Math.abs(startOpen)) * 100 : null;

  let highPrice = -Infinity;
  let highPriceMs: EpochMs | null = null;
  let lowPrice = Infinity;
  let lowPriceMs: EpochMs | null = null;
  let runningPeak = -Infinity;
  let runningPeakMs: EpochMs = first.timestampMs;
  let maxDrawdownPct = 0;
  let maxDrawdownPeakMs: EpochMs | null = null;
  let maxDrawdownPeakPrice: number | null = null;
  let maxDrawdownTroughMs: EpochMs | null = null;
  let maxDrawdownTroughPrice: number | null = null;

  let totalVolume = 0;
  let hasAnyVolume = false;

  const logReturns: number[] = [];

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i]!;
    if (c.high > highPrice) {
      highPrice = c.high;
      highPriceMs = c.timestampMs;
    }
    if (c.low < lowPrice) {
      lowPrice = c.low;
      lowPriceMs = c.timestampMs;
    }

    if (c.high > runningPeak) {
      runningPeak = c.high;
      runningPeakMs = c.timestampMs;
    }

    if (runningPeak > 0) {
      const ddPct = ((c.low - runningPeak) / runningPeak) * 100;
      if (ddPct < maxDrawdownPct) {
        maxDrawdownPct = ddPct;
        maxDrawdownPeakMs = runningPeakMs;
        maxDrawdownPeakPrice = runningPeak;
        maxDrawdownTroughMs = c.timestampMs;
        maxDrawdownTroughPrice = c.low;
      }
    }

    if (c.volume !== undefined) {
      totalVolume += c.volume;
      hasAnyVolume = true;
    }

    if (i > 0) {
      const prevClose = candles[i - 1]!.close;
      if (prevClose > 0 && c.close > 0) {
        logReturns.push(Math.log(c.close / prevClose));
      }
    }
  }

  if (!hasAnyVolume) {
    warnings.push('VOLUME_UNAVAILABLE');
  }

  let realizedVolatilityPct: number | null = null;
  if (logReturns.length >= 2) {
    let mean = 0;
    for (let i = 0; i < logReturns.length; i++) {
      mean += logReturns[i]!;
    }
    mean /= logReturns.length;

    let sumSq = 0;
    for (let i = 0; i < logReturns.length; i++) {
      const diff = logReturns[i]! - mean;
      sumSq += diff * diff;
    }
    const sampleVariance = sumSq / (logReturns.length - 1);
    realizedVolatilityPct = Math.sqrt(sampleVariance) * 100;
  }

  const priceRangeAbsolute = highPrice - lowPrice;
  const priceRangePct = lowPrice !== 0 ? (priceRangeAbsolute / Math.abs(lowPrice)) * 100 : null;

  return {
    schemaVersion: RANGE_ANALYSIS_SCHEMA_VERSION,
    generatedAtMs: nowMs,
    symbol: descriptor.symbol,
    timeframe,
    requestedRange,
    effectiveRange: {
      fromMs: first.timestampMs,
      toMs: last.timestampMs,
    },
    units,
    methodology: METHODOLOGY,
    metrics: {
      observationCount: candles.length,
      expectedObservationCount: qualityReport.summary.expectedBarCount,
      coverageRatio: qualityReport.summary.coverageRatio,
      startOpen,
      endClose,
      returnAbsolute,
      returnPct,
      highPrice,
      highPriceMs,
      lowPrice,
      lowPriceMs,
      priceRangeAbsolute,
      priceRangePct,
      maxDrawdownPct,
      maxDrawdownPeakMs,
      maxDrawdownPeakPrice,
      maxDrawdownTroughMs,
      maxDrawdownTroughPrice,
      realizedVolatilityPct,
      totalVolume: hasAnyVolume ? totalVolume : null,
    },
    qualityWarnings: warnings,
  };
}

function diffOrNull(b: number | null, a: number | null): number | null {
  return b !== null && a !== null ? b - a : null;
}

/**
 * Deterministic comparative analytics between two independently analyzed ranges (B vs A).
 * Explicitly distinguishes percentage-point differences (pp) from absolute price differences,
 * computes base-100 normalized endpoints, and emits compatibility warnings when durations,
 * timeframes, symbols, or data coverage diverge.
 */
export function compareRanges(
  rangeA: RangeAnalysisResult,
  rangeB: RangeAnalysisResult,
  nowMs: EpochMs = Math.max(rangeA.generatedAtMs, rangeB.generatedAtMs),
): RangeComparisonResult {
  const warnings: RangeComparisonWarningCode[] = [];

  if (rangeA.metrics.observationCount === 0) warnings.push('EMPTY_RANGE_A');
  if (rangeB.metrics.observationCount === 0) warnings.push('EMPTY_RANGE_B');
  if (rangeA.timeframe !== rangeB.timeframe) warnings.push('TIMEFRAME_MISMATCH');
  if (rangeA.symbol !== rangeB.symbol) warnings.push('SYMBOL_MISMATCH');

  const durA = Math.max(0, rangeA.requestedRange.toMs - rangeA.requestedRange.fromMs);
  const durB = Math.max(0, rangeB.requestedRange.toMs - rangeB.requestedRange.fromMs);
  if (durA > 0 && durB > 0) {
    const ratio = Math.max(durA, durB) / Math.min(durA, durB);
    if (ratio > 1.25) {
      warnings.push('DURATION_MISMATCH');
    }
  }

  if (rangeA.metrics.coverageRatio !== null && rangeA.metrics.coverageRatio < 1) {
    warnings.push('INCOMPLETE_COVERAGE_A');
  }
  if (rangeB.metrics.coverageRatio !== null && rangeB.metrics.coverageRatio < 1) {
    warnings.push('INCOMPLETE_COVERAGE_B');
  }
  if (rangeA.qualityWarnings.length > 0 || rangeB.qualityWarnings.length > 0) {
    warnings.push('INTEGRITY_WARNINGS_PRESENT');
  }

  const mA = rangeA.metrics;
  const mB = rangeB.metrics;

  return {
    schemaVersion: RANGE_ANALYSIS_SCHEMA_VERSION,
    generatedAtMs: nowMs,
    rangeA,
    rangeB,
    deltas: {
      returnDiffPp: diffOrNull(mB.returnPct, mA.returnPct),
      returnAbsoluteDiff: diffOrNull(mB.returnAbsolute, mA.returnAbsolute),
      maxDrawdownDiffPp: diffOrNull(mB.maxDrawdownPct, mA.maxDrawdownPct),
      realizedVolatilityDiffPp: diffOrNull(mB.realizedVolatilityPct, mA.realizedVolatilityPct),
      priceRangeDiffPp: diffOrNull(mB.priceRangePct, mA.priceRangePct),
      observationCountDiff: mB.observationCount - mA.observationCount,
      coverageRatioDiff: diffOrNull(mB.coverageRatio, mA.coverageRatio),
      normalizedEndA: mA.returnPct !== null ? 100 * (1 + mA.returnPct / 100) : null,
      normalizedEndB: mB.returnPct !== null ? 100 * (1 + mB.returnPct / 100) : null,
    },
    units: {
      diffPctPoints: 'percentage_points',
      normalizedBase: 100,
      timestamps: 'utc_epoch_ms',
    },
    compatibilityWarnings: warnings,
  };
}

export interface Base100Point {
  /** Normalized progress within the range [0..1] — distinct from raw timestamps. */
  readonly progress: number;
  /** Base-100 normalized close value relative to the range's first bar open. */
  readonly base100: number;
  /** Raw UTC epoch millisecond timestamp of the underlying candle. */
  readonly rawTimestampMs: EpochMs;
  /** True if a missing interval (> 1.5x timeframe step) precedes this point; callers MUST NOT interpolate across it. */
  readonly gapBefore: boolean;
}

/**
 * Pure zero-DOM Base-100 curve builder for Comparative Visual Intelligence.
 * Operates strictly on raw underlying candles (never visually decimated bars),
 * preserves distinct raw timestamps vs normalized [0..1] coordinates, and marks gaps
 * explicitly so curves never interpolate across missing intervals.
 */
export function buildBase100Curve(
  candles: readonly Candle[],
  timeframe: Timeframe,
): readonly Base100Point[] {
  if (candles.length === 0) return [];
  const baseOpen = candles[0]!.open;
  if (!Number.isFinite(baseOpen) || baseOpen === 0) return [];
  const stepMs = TIMEFRAME_MS[timeframe];
  const firstTs = candles[0]!.timestampMs;
  const spanMs = Math.max(0, candles[candles.length - 1]!.timestampMs - firstTs);

  const out: Base100Point[] = [];
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i]!;
    const prev = i > 0 ? candles[i - 1]! : null;
    const gapBefore = prev !== null && c.timestampMs - prev.timestampMs > stepMs * 1.5;
    const progress =
      spanMs > 0
        ? (c.timestampMs - firstTs) / spanMs
        : candles.length > 1
          ? i / (candles.length - 1)
          : 0;
    out.push({
      progress,
      base100: (c.close / baseOpen) * 100,
      rawTimestampMs: c.timestampMs,
      gapBefore,
    });
  }
  return out;
}
