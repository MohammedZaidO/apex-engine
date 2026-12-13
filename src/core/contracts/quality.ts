import type { EpochMs, TimeRange } from './time.ts';

export type FeedConnectionState = 'connected' | 'reconnecting' | 'stale' | 'disconnected';

export type GapClassification =
  | 'expected_closure'
  | 'confirmed_missing'
  | 'unknown_coverage';

export type DataQualityEventKind =
  | 'duplicate_update'
  | 'out_of_order_update'
  | 'historical_correction'
  | 'missing_interval'
  | 'stale_feed'
  | 'feed_reconnected'
  | 'invalid_payload';

export type DataQualitySeverity = 'info' | 'warning' | 'error';

export interface DataQualityEvent {
  readonly id: string;
  readonly kind: DataQualityEventKind;
  readonly severity: DataQualitySeverity;
  readonly timestampMs: EpochMs;
  readonly detectedAtMs: EpochMs;
  readonly range?: TimeRange;
  readonly gapClassification?: GapClassification;
  readonly missingBarCount?: number;
  readonly message: string;
}

export interface GapInterval {
  readonly range: TimeRange;
  readonly classification: GapClassification;
  readonly missingBarCount: number;
  readonly recovered: boolean;
}

export interface DataQualitySummary {
  readonly observedBarCount: number;
  readonly expectedBarCount: number | null;
  readonly coverageRatio: number | null;
  readonly duplicateCount: number;
  readonly outOfOrderCount: number;
  readonly correctionCount: number;
  readonly invalidPayloadCount: number;
  readonly confirmedMissingBarCount: number;
  readonly unknownCoverageBarCount: number;
}

export interface DataQualityReport {
  readonly schemaVersion: '1.0.0';
  readonly generatedAtMs: EpochMs;
  readonly connectionState: FeedConnectionState;
  readonly evaluatedRange: TimeRange | null;
  readonly summary: DataQualitySummary;
  readonly gaps: readonly GapInterval[];
  readonly events: readonly DataQualityEvent[];
}
