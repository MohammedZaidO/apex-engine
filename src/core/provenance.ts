import type { Candle, EpochMs, Timeframe } from './contracts/index.ts';

export type CandleOrigin =
  | 'historical_snapshot'
  | 'live_derived'
  | 'reconciled_history_and_live';

export type CandleFinality = 'finalized' | 'incomplete_live' | 'unknown';

export type ProvenanceEvidenceStatus =
  | 'complete_live_trace'
  | 'snapshot_only'
  | 'partial_retained_window'
  | 'unavailable';

export type CandleProvenanceEventKind =
  | 'history_snapshot'
  | 'live_tick_accepted'
  | 'live_tick_duplicate'
  | 'live_tick_delayed_close_protected'
  | 'historical_correction'
  | 'stale_revision_rejected';

export interface CandleProvenanceEvent {
  readonly timestampMs: EpochMs;
  readonly receivedAtMs: EpochMs;
  readonly kind: CandleProvenanceEventKind;
  readonly effect: string;
  readonly price?: number;
  readonly revision?: number;
}

export interface CandleProvenanceRecord {
  readonly schemaVersion: '1.0.0';
  readonly timestampMs: EpochMs;
  readonly timeframe: Timeframe;
  readonly symbol: string;
  readonly exchange: string | null;
  readonly sourceMode: string;
  readonly candle: Candle | null;
  readonly origin: CandleOrigin | null;
  readonly finality: CandleFinality;
  readonly evidenceStatus: ProvenanceEvidenceStatus;
  readonly counts: {
    readonly acceptedUpdates: number;
    readonly duplicateEvents: number;
    readonly delayedEvents: number;
    readonly delayedCloseProtected: number;
    readonly corrections: number;
    readonly latestRevision: number;
  };
  readonly events: readonly CandleProvenanceEvent[];
  readonly truncatedEventCount: number;
  readonly limitations: readonly string[];
}

interface InternalEntry {
  origin: CandleOrigin;
  acceptedUpdates: number;
  duplicateEvents: number;
  delayedEvents: number;
  delayedCloseProtected: number;
  corrections: number;
  latestRevision: number;
  events: CandleProvenanceEvent[];
  truncatedEventCount: number;
}

/**
 * Zero-DOM bounded per-candle provenance tracker (Market Event Microscope).
 * Retains only compact structured evidence (no raw provider payloads, no global state).
 * Never fabricates intrabar tick history from historical OHLC snapshots.
 */
export class CandleProvenanceTracker {
  readonly #maxTrackedCandles: number;
  readonly #maxEventsPerCandle: number;
  readonly #entries = new Map<EpochMs, InternalEntry>();

  constructor(options?: { readonly maxTrackedCandles?: number; readonly maxEventsPerCandle?: number }) {
    this.#maxTrackedCandles = Math.max(50, options?.maxTrackedCandles ?? 600);
    this.#maxEventsPerCandle = Math.max(4, options?.maxEventsPerCandle ?? 24);
  }

  clear(): void {
    this.#entries.clear();
  }

  recordHistorySnapshot(timestampMs: EpochMs, receivedAtMs: EpochMs): void {
    const existing = this.#entries.get(timestampMs);
    if (!existing) {
      this.#setEntry(timestampMs, {
        origin: 'historical_snapshot',
        acceptedUpdates: 0,
        duplicateEvents: 0,
        delayedEvents: 0,
        delayedCloseProtected: 0,
        corrections: 0,
        latestRevision: 0,
        events: [
          {
            timestampMs,
            receivedAtMs,
            kind: 'history_snapshot',
            effect: 'Loaded from historical OHLC snapshot (intrabar tick sequence unavailable).',
          },
        ],
        truncatedEventCount: 0,
      });
    } else if (existing.origin === 'live_derived') {
      existing.origin = 'reconciled_history_and_live';
      this.#appendEvent(existing, {
        timestampMs,
        receivedAtMs,
        kind: 'history_snapshot',
        effect: 'Reconciled with historical OHLC snapshot.',
      });
    }
  }

  recordLiveEvent(
    candleTimestampMs: EpochMs,
    event: CandleProvenanceEvent,
  ): void {
    let entry = this.#entries.get(candleTimestampMs);
    if (!entry) {
      entry = {
        origin: 'live_derived',
        acceptedUpdates: 0,
        duplicateEvents: 0,
        delayedEvents: 0,
        delayedCloseProtected: 0,
        corrections: 0,
        latestRevision: 0,
        events: [],
        truncatedEventCount: 0,
      };
      this.#setEntry(candleTimestampMs, entry);
    } else if (entry.origin === 'historical_snapshot' && event.kind === 'live_tick_accepted') {
      entry.origin = 'reconciled_history_and_live';
    }

    switch (event.kind) {
      case 'live_tick_accepted':
        entry.acceptedUpdates++;
        break;
      case 'live_tick_duplicate':
        entry.duplicateEvents++;
        break;
      case 'live_tick_delayed_close_protected':
        entry.delayedEvents++;
        entry.delayedCloseProtected++;
        break;
      case 'historical_correction':
        entry.corrections++;
        if (event.revision !== undefined && event.revision > entry.latestRevision) {
          entry.latestRevision = event.revision;
        }
        break;
      case 'stale_revision_rejected':
        entry.delayedEvents++;
        break;
      default:
        break;
    }

    this.#appendEvent(entry, event);
  }

  inspect(params: {
    readonly timestampMs: EpochMs;
    readonly candle: Candle | null;
    readonly latestBarTimestampMs: EpochMs | null;
    readonly timeframe: Timeframe;
    readonly symbol: string;
    readonly exchange: string | null;
    readonly sourceMode: string;
  }): CandleProvenanceRecord {
    const entry = this.#entries.get(params.timestampMs);
    const finality: CandleFinality =
      params.candle === null
        ? 'unknown'
        : params.latestBarTimestampMs !== null && params.timestampMs === params.latestBarTimestampMs
          ? 'incomplete_live'
          : 'finalized';

    if (!params.candle || !entry) {
      return {
        schemaVersion: '1.0.0',
        timestampMs: params.timestampMs,
        timeframe: params.timeframe,
        symbol: params.symbol,
        exchange: params.exchange,
        sourceMode: params.sourceMode,
        candle: params.candle,
        origin: null,
        finality,
        evidenceStatus: 'unavailable',
        counts: {
          acceptedUpdates: 0,
          duplicateEvents: 0,
          delayedEvents: 0,
          delayedCloseProtected: 0,
          corrections: 0,
          latestRevision: 0,
        },
        events: [],
        truncatedEventCount: 0,
        limitations: ['No retained provenance evidence exists for this timestamp.'],
      };
    }

    const limitations: string[] = [];
    let evidenceStatus: ProvenanceEvidenceStatus;
    if (entry.origin === 'historical_snapshot' && entry.corrections === 0) {
      evidenceStatus = 'snapshot_only';
      limitations.push(
        'Historical OHLC snapshot provides bar-level summary only; intrabar tick-level provenance is unavailable and never fabricated.',
      );
    } else if (entry.truncatedEventCount > 0) {
      evidenceStatus = 'partial_retained_window';
      limitations.push(
        `Retained the most recent ${entry.events.length} events (${entry.truncatedEventCount} older events evicted by bounded memory cap).`,
      );
    } else {
      evidenceStatus = 'complete_live_trace';
    }

    if (params.candle.volume === undefined) {
      limitations.push(
        'Incremental per-tick volume is unavailable for this live candle (cumulative day_volume is never summed as trade size).',
      );
    }

    return {
      schemaVersion: '1.0.0',
      timestampMs: params.timestampMs,
      timeframe: params.timeframe,
      symbol: params.symbol,
      exchange: params.exchange,
      sourceMode: params.sourceMode,
      candle: params.candle,
      origin: entry.origin,
      finality,
      evidenceStatus,
      counts: {
        acceptedUpdates: entry.acceptedUpdates,
        duplicateEvents: entry.duplicateEvents,
        delayedEvents: entry.delayedEvents,
        delayedCloseProtected: entry.delayedCloseProtected,
        corrections: entry.corrections,
        latestRevision: entry.latestRevision,
      },
      events: entry.events.slice(),
      truncatedEventCount: entry.truncatedEventCount,
      limitations,
    };
  }

  #setEntry(ts: EpochMs, entry: InternalEntry): void {
    if (!this.#entries.has(ts) && this.#entries.size >= this.#maxTrackedCandles) {
      const oldest = this.#entries.keys().next().value;
      if (oldest !== undefined) this.#entries.delete(oldest);
    }
    this.#entries.set(ts, entry);
  }

  #appendEvent(entry: InternalEntry, event: CandleProvenanceEvent): void {
    if (entry.events.length >= this.#maxEventsPerCandle) {
      entry.events.shift();
      entry.truncatedEventCount++;
    }
    entry.events.push(event);
  }
}
