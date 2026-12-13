import type {
  Candle,
  DataQualityReport,
  EpochMs,
  RangeAnalysisResult,
  RangeQualityWarningCode,
  SeriesDescriptor,
  TimeRange,
  Timeframe,
} from './contracts/index.ts';
import { RANGE_ANALYSIS_SCHEMA_VERSION } from './contracts/index.ts';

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
        lowPrice: null,
        priceRangeAbsolute: null,
        priceRangePct: null,
        maxDrawdownPct: null,
        maxDrawdownPeakMs: null,
        maxDrawdownTroughMs: null,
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
  let lowPrice = Infinity;
  let runningPeak = -Infinity;
  let runningPeakMs: EpochMs = first.timestampMs;
  let maxDrawdownPct = 0;
  let maxDrawdownPeakMs: EpochMs | null = null;
  let maxDrawdownTroughMs: EpochMs | null = null;

  let totalVolume = 0;
  let hasAnyVolume = false;

  const logReturns: number[] = [];

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i]!;
    if (c.high > highPrice) highPrice = c.high;
    if (c.low < lowPrice) lowPrice = c.low;

    if (c.high > runningPeak) {
      runningPeak = c.high;
      runningPeakMs = c.timestampMs;
    }

    if (runningPeak > 0) {
      const ddPct = ((c.low - runningPeak) / runningPeak) * 100;
      if (ddPct < maxDrawdownPct) {
        maxDrawdownPct = ddPct;
        maxDrawdownPeakMs = runningPeakMs;
        maxDrawdownTroughMs = c.timestampMs;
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
      lowPrice,
      priceRangeAbsolute,
      priceRangePct,
      maxDrawdownPct,
      maxDrawdownPeakMs,
      maxDrawdownTroughMs,
      realizedVolatilityPct,
      totalVolume: hasAnyVolume ? totalVolume : null,
    },
    qualityWarnings: warnings,
  };
}
