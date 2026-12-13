import type {
  Candle,
  DataQualityEvent,
  DataQualityEventKind,
  DataQualityReport,
  DataQualitySeverity,
  EpochMs,
  FeedConnectionState,
  GapClassification,
  GapInterval,
  MarketCalendarHint,
  TimeRange,
  Timeframe,
} from './contracts/index.ts';
import { TIMEFRAME_MS } from './contracts/index.ts';

export interface IntegrityTrackerConfig {
  readonly maxEvents?: number;
}

const DEFAULT_MAX_EVENTS = 500;

function rangesOverlap(a: TimeRange, b: TimeRange): boolean {
  return a.fromMs <= b.toMs && b.fromMs <= a.toMs;
}

function isWithinKnownClosure(gap: TimeRange, calendar: MarketCalendarHint): boolean {
  if (calendar.knownClosures) {
    for (let i = 0; i < calendar.knownClosures.length; i++) {
      const closure = calendar.knownClosures[i]!;
      if (gap.fromMs >= closure.fromMs && gap.toMs <= closure.toMs) {
        return true;
      }
    }
  }
  return false;
}

function isTimestampInsideActiveSession(tsMs: EpochMs, calendar: MarketCalendarHint): boolean {
  if (calendar.continuous24x7) {
    return true;
  }
  if (!calendar.sessions || calendar.sessions.length === 0) {
    return false;
  }
  const d = new Date(tsMs);
  const day = d.getUTCDay();
  const minuteUtc = d.getUTCHours() * 60 + d.getUTCMinutes();
  for (let i = 0; i < calendar.sessions.length; i++) {
    const s = calendar.sessions[i]!;
    if (s.dayOfWeekUtc === day && minuteUtc >= s.openMinuteUtc && minuteUtc < s.closeMinuteUtc) {
      return true;
    }
  }
  return false;
}

/**
 * Classifies a bar-level gap between two consecutive candles.
 * Never classifies a quiet tick interval as a missing candle; operates strictly on bar-open timestamps.
 */
export function classifyBarGap(
  gapRange: TimeRange,
  calendar: MarketCalendarHint | undefined,
  disconnectWindows: readonly TimeRange[],
): GapClassification {
  // If an explicit feed disconnect/reconnect outage overlapped this gap, it is confirmed missing.
  for (let i = 0; i < disconnectWindows.length; i++) {
    if (rangesOverlap(gapRange, disconnectWindows[i]!)) {
      return 'confirmed_missing';
    }
  }

  if (!calendar) {
    return 'unknown_coverage';
  }

  if (isWithinKnownClosure(gapRange, calendar)) {
    return 'expected_closure';
  }

  if (calendar.continuous24x7) {
    return 'confirmed_missing';
  }

  if (calendar.sessions && calendar.sessions.length > 0) {
    const midpoint = Math.floor((gapRange.fromMs + gapRange.toMs) / 2);
    const startActive = isTimestampInsideActiveSession(gapRange.fromMs, calendar);
    const midActive = isTimestampInsideActiveSession(midpoint, calendar);
    const endActive = isTimestampInsideActiveSession(gapRange.toMs, calendar);
    if (!startActive && !midActive && !endActive) {
      return 'expected_closure';
    }
    return 'confirmed_missing';
  }

  return 'unknown_coverage';
}

/**
 * Tracks stream reliability, anomaly counters, disconnect outage windows,
 * and bar-level gap classification for the Data Integrity Lens.
 */
export class IntegrityTracker {
  #events: DataQualityEvent[] = [];
  #maxEvents: number;
  #seq = 0;
  #connectionState: FeedConnectionState = 'disconnected';
  #activeDisconnectStartMs: EpochMs | null = null;
  #disconnectWindows: TimeRange[] = [];

  #duplicateCount = 0;
  #outOfOrderCount = 0;
  #correctionCount = 0;
  #invalidPayloadCount = 0;

  constructor(config: IntegrityTrackerConfig = {}) {
    this.#maxEvents = Math.max(10, config.maxEvents ?? DEFAULT_MAX_EVENTS);
  }

  get connectionState(): FeedConnectionState {
    return this.#connectionState;
  }

  reset(): void {
    this.#events = [];
    this.#disconnectWindows = [];
    this.#activeDisconnectStartMs = null;
    this.#duplicateCount = 0;
    this.#outOfOrderCount = 0;
    this.#correctionCount = 0;
    this.#invalidPayloadCount = 0;
  }

  setConnectionState(state: FeedConnectionState, atMs: EpochMs): DataQualityEvent | null {
    const prev = this.#connectionState;
    this.#connectionState = state;

    if (prev === state) {
      return null;
    }

    if ((state === 'disconnected' || state === 'reconnecting') && this.#activeDisconnectStartMs === null) {
      this.#activeDisconnectStartMs = atMs;
    }

    if (state === 'stale') {
      return this.recordEvent({
        kind: 'stale_feed',
        severity: 'warning',
        timestampMs: atMs,
        detectedAtMs: atMs,
        message: 'No live market updates received within stale threshold.',
      });
    }

    if (state === 'connected' && this.#activeDisconnectStartMs !== null) {
      const outageRange: TimeRange = { fromMs: this.#activeDisconnectStartMs, toMs: atMs };
      this.#disconnectWindows.push(outageRange);
      if (this.#disconnectWindows.length > 200) {
        this.#disconnectWindows.shift();
      }
      this.#activeDisconnectStartMs = null;
      return this.recordEvent({
        kind: 'feed_reconnected',
        severity: 'info',
        timestampMs: atMs,
        detectedAtMs: atMs,
        range: outageRange,
        message: `Feed reconnected after ${Math.max(0, atMs - outageRange.fromMs)}ms outage.`,
      });
    }

    return null;
  }

  recordEvent(params: {
    readonly kind: DataQualityEventKind;
    readonly severity: DataQualitySeverity;
    readonly timestampMs: EpochMs;
    readonly detectedAtMs: EpochMs;
    readonly range?: TimeRange;
    readonly gapClassification?: GapClassification;
    readonly missingBarCount?: number;
    readonly message: string;
  }): DataQualityEvent {
    switch (params.kind) {
      case 'duplicate_update':
        this.#duplicateCount++;
        break;
      case 'out_of_order_update':
        this.#outOfOrderCount++;
        break;
      case 'historical_correction':
        this.#correctionCount++;
        break;
      case 'invalid_payload':
        this.#invalidPayloadCount++;
        break;
      default:
        break;
    }

    this.#seq++;
    const event: DataQualityEvent = {
      id: `dq-${this.#seq}`,
      kind: params.kind,
      severity: params.severity,
      timestampMs: params.timestampMs,
      detectedAtMs: params.detectedAtMs,
      message: params.message,
      ...(params.range !== undefined ? { range: params.range } : {}),
      ...(params.gapClassification !== undefined ? { gapClassification: params.gapClassification } : {}),
      ...(params.missingBarCount !== undefined ? { missingBarCount: params.missingBarCount } : {}),
    };

    this.#events.push(event);
    if (this.#events.length > this.#maxEvents) {
      this.#events.shift();
    }
    return event;
  }

  getEvents(range?: TimeRange): DataQualityEvent[] {
    if (!range) {
      return [...this.#events];
    }
    return this.#events.filter(
      (e) =>
        (e.timestampMs >= range.fromMs && e.timestampMs <= range.toMs) ||
        (e.range !== undefined && rangesOverlap(e.range, range)),
    );
  }

  /**
   * Computes a complete DataQualityReport over the supplied sorted ascending candles.
   */
  buildReport(params: {
    readonly candles: readonly Candle[];
    readonly timeframe: Timeframe;
    readonly calendar?: MarketCalendarHint | undefined;
    readonly range?: TimeRange | undefined;
    readonly nowMs: EpochMs;
  }): DataQualityReport {
    const { candles, timeframe, calendar, range, nowMs } = params;
    const intervalMs = TIMEFRAME_MS[timeframe];
    const gaps: GapInterval[] = [];

    let confirmedMissingBarCount = 0;
    let unknownCoverageBarCount = 0;

    for (let i = 1; i < candles.length; i++) {
      const prev = candles[i - 1]!;
      const curr = candles[i]!;
      const delta = curr.timestampMs - prev.timestampMs;
      if (delta > intervalMs) {
        const missingBarCount = Math.max(1, Math.round(delta / intervalMs) - 1);
        const gapRange: TimeRange = {
          fromMs: prev.timestampMs + intervalMs,
          toMs: curr.timestampMs - intervalMs,
        };
        const classification = classifyBarGap(gapRange, calendar, this.#disconnectWindows);
        if (classification === 'confirmed_missing') {
          confirmedMissingBarCount += missingBarCount;
        } else if (classification === 'unknown_coverage') {
          unknownCoverageBarCount += missingBarCount;
        }
        gaps.push({
          range: gapRange,
          classification,
          missingBarCount,
          recovered: false,
        });
      }
    }

    const observedBarCount = candles.length;
    // Expected bars are determinable when either calendar is provided or no unknown-coverage gaps exist.
    let expectedBarCount: number | null = null;
    let coverageRatio: number | null = null;
    if (observedBarCount > 0) {
      if (calendar !== undefined || unknownCoverageBarCount === 0) {
        expectedBarCount = observedBarCount + confirmedMissingBarCount;
        coverageRatio = expectedBarCount > 0 ? observedBarCount / expectedBarCount : 1;
      }
    }

    const evaluatedRange: TimeRange | null =
      range ??
      (candles.length > 0
        ? {
            fromMs: candles[0]!.timestampMs,
            toMs: candles[candles.length - 1]!.timestampMs,
          }
        : null);

    return {
      schemaVersion: '1.0.0',
      generatedAtMs: nowMs,
      connectionState: this.#connectionState,
      evaluatedRange,
      summary: {
        observedBarCount,
        expectedBarCount,
        coverageRatio,
        duplicateCount: this.#duplicateCount,
        outOfOrderCount: this.#outOfOrderCount,
        correctionCount: this.#correctionCount,
        invalidPayloadCount: this.#invalidPayloadCount,
        confirmedMissingBarCount,
        unknownCoverageBarCount,
      },
      gaps,
      events: this.getEvents(range),
    };
  }
}
