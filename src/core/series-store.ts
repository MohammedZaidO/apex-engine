import type {
  Candle,
  CandleUpdateEvent,
  EpochMs,
  HistoryLoadOptions,
  HistoryLoadReceipt,
  MarketUpdateEvent,
  OutOfOrderPolicy,
  TickEvent,
  Timeframe,
  UpdateReceipt,
} from './contracts/index.ts';
import { alignTimestampToTimeframe, validateCandle, validateTickEvent } from './validation.ts';
import { CandleProvenanceTracker } from './provenance.ts';
import type { CandleProvenanceRecord } from './provenance.ts';

interface InternalBar {
  timestampMs: EpochMs;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number | undefined;
  firstTickTimestampMs: EpochMs;
  lastTickTimestampMs: EpochMs;
  revision: number;
  lastTickFingerprint: string | null;
}

export interface SeriesStoreConfig {
  readonly maxBars?: number;
  readonly maxSeenEventIds?: number;
  readonly outOfOrderPolicy?: OutOfOrderPolicy;
  readonly timeframe?: Timeframe;
}

export interface HistoryLoadOutcome {
  readonly receipt: HistoryLoadReceipt;
  readonly prependedCount: number;
  readonly evictedCount: number;
}

export interface StoreUpdateOutcome {
  readonly receipt: UpdateReceipt;
  readonly affectedIndex: number;
  readonly barAdded: boolean;
  readonly previousCandle?: Candle;
  readonly nextCandle?: Candle;
}

const DEFAULT_MAX_BARS = 50_000;
const DEFAULT_MAX_SEEN_EVENT_IDS = 10_000;

function toPublicCandle(bar: InternalBar): Candle {
  return bar.volume !== undefined
    ? {
        timestampMs: bar.timestampMs,
        open: bar.open,
        high: bar.high,
        low: bar.low,
        close: bar.close,
        volume: bar.volume,
      }
    : {
        timestampMs: bar.timestampMs,
        open: bar.open,
        high: bar.high,
        low: bar.low,
        close: bar.close,
      };
}

function fromCandle(candle: Candle, revision = 0): InternalBar {
  return {
    timestampMs: candle.timestampMs,
    open: candle.open,
    high: candle.high,
    low: candle.low,
    close: candle.close,
    volume: candle.volume,
    firstTickTimestampMs: candle.timestampMs,
    lastTickTimestampMs: candle.timestampMs,
    revision,
    lastTickFingerprint: null,
  };
}

function candlesEqual(a: InternalBar, b: Candle): boolean {
  return (
    a.timestampMs === b.timestampMs &&
    a.open === b.open &&
    a.high === b.high &&
    a.low === b.low &&
    a.close === b.close &&
    a.volume === b.volume
  );
}

/**
 * Sorted, bounded, encapsulated OHLCV series store.
 * Raw internal bars are stored in private class fields and never exposed by mutable reference.
 */
export class SeriesStore {
  #bars: InternalBar[] = [];
  #timeframe: Timeframe;
  #maxBars: number;
  #outOfOrderPolicy: OutOfOrderPolicy;
  #maxSeenEventIds: number;
  #seenEventIds = new Set<string>();
  readonly #provenance = new CandleProvenanceTracker();

  constructor(config: SeriesStoreConfig = {}) {
    this.#timeframe = config.timeframe ?? '1m';
    this.#maxBars = Math.max(1, config.maxBars ?? DEFAULT_MAX_BARS);
    this.#maxSeenEventIds = Math.max(16, config.maxSeenEventIds ?? DEFAULT_MAX_SEEN_EVENT_IDS);
    this.#outOfOrderPolicy = config.outOfOrderPolicy ?? 'quarantine';
  }

  get length(): number {
    return this.#bars.length;
  }

  get timeframe(): Timeframe {
    return this.#timeframe;
  }

  get maxBars(): number {
    return this.#maxBars;
  }

  setTimeframe(timeframe: Timeframe): void {
    this.#timeframe = timeframe;
  }

  setOutOfOrderPolicy(policy: OutOfOrderPolicy): void {
    this.#outOfOrderPolicy = policy;
  }

  clear(): void {
    this.#bars = [];
    this.#seenEventIds.clear();
    this.#provenance.clear();
  }

  getCandleProvenance(params: {
    readonly timestampMs: EpochMs;
    readonly symbol: string;
    readonly exchange?: string | null;
    readonly sourceMode?: string;
  }): CandleProvenanceRecord {
    const idx = this.findIndexByTimestamp(params.timestampMs);
    const bar = idx >= 0 ? toPublicCandle(this.#bars[idx]!) : null;
    return this.#provenance.inspect({
      timestampMs: params.timestampMs,
      candle: bar,
      latestBarTimestampMs: this.getLastTimestampMs(),
      timeframe: this.#timeframe,
      symbol: params.symbol,
      exchange: params.exchange ?? null,
      sourceMode: params.sourceMode ?? 'unknown',
    });
  }

  getBarAt(index: number): Candle | null {
    if (index < 0 || index >= this.#bars.length) {
      return null;
    }
    return toPublicCandle(this.#bars[index]!);
  }

  getFirstTimestampMs(): EpochMs | null {
    return this.#bars.length > 0 ? this.#bars[0]!.timestampMs : null;
  }

  getLastTimestampMs(): EpochMs | null {
    return this.#bars.length > 0 ? this.#bars[this.#bars.length - 1]!.timestampMs : null;
  }

  getAllCandles(): Candle[] {
    const out = new Array<Candle>(this.#bars.length);
    for (let i = 0; i < this.#bars.length; i++) {
      out[i] = toPublicCandle(this.#bars[i]!);
    }
    return out;
  }

  /**
   * Binary-search exact timestamp lookup. Returns index or -1 if absent.
   */
  findIndexByTimestamp(timestampMs: EpochMs): number {
    let lo = 0;
    let hi = this.#bars.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      const midTs = this.#bars[mid]!.timestampMs;
      if (midTs === timestampMs) return mid;
      if (midTs < timestampMs) lo = mid + 1;
      else hi = mid - 1;
    }
    return -1;
  }

  /**
   * Lower bound: first index with bar.timestampMs >= timestampMs (or length if all are smaller).
   */
  lowerBound(timestampMs: EpochMs): number {
    let lo = 0;
    let hi = this.#bars.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.#bars[mid]!.timestampMs < timestampMs) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  /**
   * Upper bound: first index with bar.timestampMs > timestampMs (or length if none).
   */
  upperBound(timestampMs: EpochMs): number {
    let lo = 0;
    let hi = this.#bars.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.#bars[mid]!.timestampMs <= timestampMs) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  /**
   * Returns a defensive slice of bars for logical index bounds [fromIndex, toIndex] inclusive.
   */
  getVisibleSlice(fromIndex: number, toIndex: number): Candle[] {
    if (this.#bars.length === 0 || toIndex < 0 || fromIndex >= this.#bars.length || fromIndex > toIndex) {
      return [];
    }
    const start = Math.max(0, Math.floor(fromIndex));
    const end = Math.min(this.#bars.length - 1, Math.ceil(toIndex));
    const out: Candle[] = [];
    for (let i = start; i <= end; i++) {
      out.push(toPublicCandle(this.#bars[i]!));
    }
    return out;
  }

  /**
   * Binary-search query for all bars with timestampMs in [fromMs, toMs] inclusive.
   */
  getRangeByTime(fromMs: EpochMs, toMs: EpochMs): Candle[] {
    if (this.#bars.length === 0 || fromMs > toMs) {
      return [];
    }
    const start = this.lowerBound(fromMs);
    const endExclusive = this.upperBound(toMs);
    if (start >= endExclusive) {
      return [];
    }
    const out: Candle[] = [];
    for (let i = start; i < endExclusive; i++) {
      out.push(toPublicCandle(this.#bars[i]!));
    }
    return out;
  }

  setHistory(candles: readonly Candle[], options: HistoryLoadOptions = {}): HistoryLoadOutcome {
    const mode = options.mode ?? 'replace';
    if (options.timeframe) {
      this.#timeframe = options.timeframe;
    }

    let rejectedCount = 0;
    let duplicateCount = 0;
    const valid: Candle[] = [];

    for (let i = 0; i < candles.length; i++) {
      const c = candles[i]!;
      if (!validateCandle(c).valid) {
        rejectedCount++;
        continue;
      }
      valid.push(c);
    }

    // Sort ascending by timestampMs
    valid.sort((a, b) => a.timestampMs - b.timestampMs);

    // Deduplicate incoming batch (keep last revision for same timestamp, count duplicates)
    const dedupedIncoming: InternalBar[] = [];
    for (let i = 0; i < valid.length; i++) {
      const c = valid[i]!;
      const prev = dedupedIncoming[dedupedIncoming.length - 1];
      if (prev && prev.timestampMs === c.timestampMs) {
        duplicateCount++;
        dedupedIncoming[dedupedIncoming.length - 1] = fromCandle(c, prev.revision + 1);
      } else {
        dedupedIncoming.push(fromCandle(c, 0));
      }
    }

    let prependedCount = 0;
    let evictedCount = 0;

    if (mode === 'replace') {
      this.#seenEventIds.clear();
      this.#provenance.clear();
      this.#bars = dedupedIncoming;
      evictedCount = this.#enforceMaxBars();
      const snapAt = Date.now();
      const start = Math.max(0, this.#bars.length - 600);
      for (let i = start; i < this.#bars.length; i++) {
        this.#provenance.recordHistorySnapshot(this.#bars[i]!.timestampMs, snapAt);
      }
    } else {
      // mode === 'prepend': merge older/backfill history cleanly with existing bars
      const existingFirstTs = this.getFirstTimestampMs();
      const merged: InternalBar[] = [];
      let i = 0;
      let j = 0;

      while (i < dedupedIncoming.length && j < this.#bars.length) {
        const inc = dedupedIncoming[i]!;
        const cur = this.#bars[j]!;
        if (inc.timestampMs < cur.timestampMs) {
          merged.push(inc);
          if (existingFirstTs !== null && inc.timestampMs < existingFirstTs) {
            prependedCount++;
          }
          i++;
        } else if (inc.timestampMs > cur.timestampMs) {
          merged.push(cur);
          j++;
        } else {
          // Existing timestamp overlap: keep existing live bar, count duplicate
          duplicateCount++;
          merged.push(cur);
          i++;
          j++;
        }
      }

      while (i < dedupedIncoming.length) {
        const inc = dedupedIncoming[i]!;
        merged.push(inc);
        if (existingFirstTs !== null && inc.timestampMs < existingFirstTs) {
          prependedCount++;
        }
        i++;
      }
      while (j < this.#bars.length) {
        merged.push(this.#bars[j]!);
        j++;
      }

      this.#bars = merged;
      evictedCount = this.#enforceMaxBars();
      if (evictedCount > 0 && prependedCount > 0) {
        prependedCount = Math.max(0, prependedCount - evictedCount);
      }
    }

    return {
      receipt: {
        acceptedCount: dedupedIncoming.length,
        rejectedCount,
        duplicateCount,
        totalCount: this.#bars.length,
      },
      prependedCount,
      evictedCount,
    };
  }

  pushUpdate(event: MarketUpdateEvent): StoreUpdateOutcome {
    if (event.kind === 'tick') {
      return this.#applyTick(event);
    }
    return this.#applyCandleUpdate(event);
  }

  #applyTick(tick: TickEvent): StoreUpdateOutcome {
    const check = validateTickEvent(tick);
    if (!check.valid) {
      return {
        receipt: {
          status: 'rejected',
          timestampMs: tick.timestampMs,
          ...(check.reason !== undefined ? { reason: check.reason } : {}),
        },
        affectedIndex: -1,
        barAdded: false,
      };
    }

    // Explicit event identity check (never assume timestamp alone uniquely identifies trades)
    if (tick.sequenceId !== undefined) {
      const eventKey = `tick:${tick.symbol}:${String(tick.sequenceId)}`;
      if (this.#hasSeenEventId(eventKey)) {
        return {
          receipt: {
            status: 'duplicate',
            timestampMs: tick.timestampMs,
            reason: `Duplicate tick sequenceId ${String(tick.sequenceId)}.`,
          },
          affectedIndex: -1,
          barAdded: false,
        };
      }
      this.#recordEventId(eventKey);
    }

    const bucketMs = alignTimestampToTimeframe(tick.timestampMs, this.#timeframe);
    const lastIdx = this.#bars.length - 1;
    const lastBar = lastIdx >= 0 ? this.#bars[lastIdx]! : null;

    // Empty store or brand-new newer bar
    if (!lastBar || bucketMs > lastBar.timestampMs) {
      const newBar: InternalBar = {
        timestampMs: bucketMs,
        open: tick.price,
        high: tick.price,
        low: tick.price,
        close: tick.price,
        volume: tick.size,
        firstTickTimestampMs: tick.timestampMs,
        lastTickTimestampMs: tick.timestampMs,
        revision: 0,
        lastTickFingerprint: `${tick.timestampMs}:${tick.price}:${tick.size ?? ''}`,
      };
      this.#bars.push(newBar);
      this.#enforceMaxBars();
      const idx = this.#bars.length - 1;
      return {
        receipt: { status: 'accepted', timestampMs: tick.timestampMs },
        affectedIndex: idx,
        barAdded: true,
        nextCandle: toPublicCandle(newBar),
      };
    }

    // Active (latest) bar update
    if (bucketMs === lastBar.timestampMs) {
      const fingerprint = `${tick.timestampMs}:${tick.price}:${tick.size ?? ''}`;
      if (tick.sequenceId === undefined && lastBar.lastTickFingerprint === fingerprint) {
        this.#provenance.recordLiveEvent(lastBar.timestampMs, {
          timestampMs: tick.timestampMs,
          receivedAtMs: Date.now(),
          kind: 'live_tick_duplicate',
          effect: 'Duplicate tick ignored via payload fingerprint; OHLCV unchanged.',
          price: tick.price,
        });
        return {
          receipt: {
            status: 'duplicate',
            timestampMs: tick.timestampMs,
            reason: 'Identical tick payload without distinct sequenceId.',
          },
          affectedIndex: lastIdx,
          barAdded: false,
        };
      }

      const prev = toPublicCandle(lastBar);
      if (tick.price > lastBar.high) lastBar.high = tick.price;
      if (tick.price < lastBar.low) lastBar.low = tick.price;

      const delayedCloseProtected = tick.timestampMs < lastBar.lastTickTimestampMs;
      if (!delayedCloseProtected) {
        lastBar.close = tick.price;
        lastBar.lastTickTimestampMs = tick.timestampMs;
      }
      if (tick.timestampMs < lastBar.firstTickTimestampMs) {
        lastBar.open = tick.price;
        lastBar.firstTickTimestampMs = tick.timestampMs;
      }

      if (tick.size !== undefined) {
        lastBar.volume = (lastBar.volume ?? 0) + tick.size;
      }
      lastBar.revision++;
      lastBar.lastTickFingerprint = fingerprint;

      this.#provenance.recordLiveEvent(lastBar.timestampMs, {
        timestampMs: tick.timestampMs,
        receivedAtMs: Date.now(),
        kind: delayedCloseProtected ? 'live_tick_delayed_close_protected' : 'live_tick_accepted',
        effect: delayedCloseProtected
          ? `Delayed intrabar tick (${tick.price}); close preserved at ${lastBar.close} while high/low updated.`
          : `Accepted live tick (${tick.price}); updated active candle close.`,
        price: tick.price,
        revision: lastBar.revision,
      });

      return {
        receipt: { status: 'accepted', timestampMs: tick.timestampMs },
        affectedIndex: lastIdx,
        barAdded: false,
        previousCandle: prev,
        nextCandle: toPublicCandle(lastBar),
      };
    }

    // Out-of-order tick targeting an older closed bar (bucketMs < lastBar.timestampMs)
    if (this.#outOfOrderPolicy === 'upsert_if_missing') {
      const insertIdx = this.lowerBound(bucketMs);
      const existing = this.#bars[insertIdx];
      if (!existing || existing.timestampMs !== bucketMs) {
        const backfilledBar: InternalBar = {
          timestampMs: bucketMs,
          open: tick.price,
          high: tick.price,
          low: tick.price,
          close: tick.price,
          volume: tick.size,
          firstTickTimestampMs: tick.timestampMs,
          lastTickTimestampMs: tick.timestampMs,
          revision: 0,
          lastTickFingerprint: `${tick.timestampMs}:${tick.price}:${tick.size ?? ''}`,
        };
        this.#bars.splice(insertIdx, 0, backfilledBar);
        this.#enforceMaxBars();
        return {
          receipt: {
            status: 'out_of_order',
            timestampMs: tick.timestampMs,
            reason: 'Backfilled missing historical bar from late tick.',
          },
          affectedIndex: insertIdx,
          barAdded: true,
          nextCandle: toPublicCandle(backfilledBar),
        };
      }
    }

    return {
      receipt: {
        status: 'out_of_order',
        timestampMs: tick.timestampMs,
        reason: 'Late tick arrived for already-closed bar; quarantined to protect closed OHLC.',
      },
      affectedIndex: -1,
      barAdded: false,
    };
  }

  #applyCandleUpdate(event: CandleUpdateEvent): StoreUpdateOutcome {
    const check = validateCandle(event.candle);
    if (!check.valid) {
      return {
        receipt: {
          status: 'rejected',
          timestampMs: event.candle.timestampMs,
          ...(check.reason !== undefined ? { reason: check.reason } : {}),
        },
        affectedIndex: -1,
        barAdded: false,
      };
    }

    if (event.sequenceId !== undefined) {
      const eventKey = `candle:${event.symbol}:${event.timeframe}:${String(event.sequenceId)}`;
      if (this.#hasSeenEventId(eventKey)) {
        return {
          receipt: {
            status: 'duplicate',
            timestampMs: event.candle.timestampMs,
            reason: `Duplicate candle sequenceId ${String(event.sequenceId)}.`,
          },
          affectedIndex: -1,
          barAdded: false,
        };
      }
      this.#recordEventId(eventKey);
    }

    const incoming = event.candle;
    const lastIdx = this.#bars.length - 1;
    const lastBar = lastIdx >= 0 ? this.#bars[lastIdx]! : null;

    // Authoritative historical correction or backfill
    if (event.kind === 'correction') {
      const idx = this.lowerBound(incoming.timestampMs);
      const existing = this.#bars[idx];
      if (existing && existing.timestampMs === incoming.timestampMs) {
        if (candlesEqual(existing, incoming)) {
          return {
            receipt: {
              status: 'duplicate',
              timestampMs: incoming.timestampMs,
              reason: 'Correction payload identical to stored candle.',
            },
            affectedIndex: idx,
            barAdded: false,
          };
        }
        if (event.revision !== undefined && event.revision < existing.revision) {
          this.#provenance.recordLiveEvent(incoming.timestampMs, {
            timestampMs: incoming.timestampMs,
            receivedAtMs: Date.now(),
            kind: 'stale_revision_rejected',
            effect: `Rejected stale correction revision ${event.revision} (< stored ${existing.revision}).`,
            revision: event.revision,
          });
          return {
            receipt: {
              status: 'out_of_order',
              timestampMs: incoming.timestampMs,
              reason: `Stale correction revision ${event.revision} < stored revision ${existing.revision}.`,
            },
            affectedIndex: idx,
            barAdded: false,
          };
        }
        const prev = toPublicCandle(existing);
        const nextRev = event.revision ?? existing.revision + 1;
        const revised = fromCandle(incoming, nextRev);
        // Preserve tick high-water/low-water timestamps so delayed ticks cannot overwrite close
        revised.firstTickTimestampMs = Math.min(existing.firstTickTimestampMs, incoming.timestampMs);
        revised.lastTickTimestampMs = Math.max(existing.lastTickTimestampMs, incoming.timestampMs);
        revised.lastTickFingerprint = existing.lastTickFingerprint;
        this.#bars[idx] = revised;
        this.#provenance.recordLiveEvent(incoming.timestampMs, {
          timestampMs: incoming.timestampMs,
          receivedAtMs: Date.now(),
          kind: 'historical_correction',
          effect: `Authoritative historical correction applied (rev ${nextRev}, close ${prev.close} -> ${incoming.close}).`,
          price: incoming.close,
          revision: nextRev,
        });
        return {
          receipt: { status: 'corrected', timestampMs: incoming.timestampMs },
          affectedIndex: idx,
          barAdded: false,
          previousCandle: prev,
          nextCandle: incoming,
        };
      }

      // Authoritative backfill for a missing historical slot
      const inserted = fromCandle(incoming, event.revision ?? 1);
      this.#bars.splice(idx, 0, inserted);
      this.#enforceMaxBars();
      return {
        receipt: {
          status: 'corrected',
          timestampMs: incoming.timestampMs,
          reason: 'Authoritative backfill inserted missing historical bar.',
        },
        affectedIndex: idx,
        barAdded: true,
        nextCandle: incoming,
      };
    }

    // Standard live candle update
    if (!lastBar || incoming.timestampMs > lastBar.timestampMs) {
      const appended = fromCandle(incoming, event.revision ?? 0);
      this.#bars.push(appended);
      this.#enforceMaxBars();
      return {
        receipt: { status: 'accepted', timestampMs: incoming.timestampMs },
        affectedIndex: this.#bars.length - 1,
        barAdded: true,
        nextCandle: incoming,
      };
    }

    if (incoming.timestampMs === lastBar.timestampMs) {
      if (candlesEqual(lastBar, incoming)) {
        return {
          receipt: {
            status: 'duplicate',
            timestampMs: incoming.timestampMs,
            reason: 'Identical live candle snapshot.',
          },
          affectedIndex: lastIdx,
          barAdded: false,
        };
      }
      const prev = toPublicCandle(lastBar);
      const updated = fromCandle(incoming, event.revision ?? lastBar.revision + 1);
      updated.firstTickTimestampMs = Math.min(lastBar.firstTickTimestampMs, incoming.timestampMs);
      updated.lastTickTimestampMs = Math.max(lastBar.lastTickTimestampMs, incoming.timestampMs);
      updated.lastTickFingerprint = lastBar.lastTickFingerprint;
      this.#bars[lastIdx] = updated;
      return {
        receipt: { status: 'accepted', timestampMs: incoming.timestampMs },
        affectedIndex: lastIdx,
        barAdded: false,
        previousCandle: prev,
        nextCandle: incoming,
      };
    }

    // Out-of-order standard candle (incoming.timestampMs < lastBar.timestampMs)
    if (this.#outOfOrderPolicy === 'upsert_if_missing') {
      const idx = this.lowerBound(incoming.timestampMs);
      const existing = this.#bars[idx];
      if (!existing || existing.timestampMs !== incoming.timestampMs) {
        this.#bars.splice(idx, 0, fromCandle(incoming, event.revision ?? 0));
        this.#enforceMaxBars();
        return {
          receipt: {
            status: 'out_of_order',
            timestampMs: incoming.timestampMs,
            reason: 'Backfilled missing historical bar from out-of-order candle.',
          },
          affectedIndex: idx,
          barAdded: true,
          nextCandle: incoming,
        };
      }
    }

    return {
      receipt: {
        status: 'out_of_order',
        timestampMs: incoming.timestampMs,
        reason: 'Out-of-order candle older than latest bar; use kind="correction" to revise history.',
      },
      affectedIndex: -1,
      barAdded: false,
    };
  }

  #enforceMaxBars(): number {
    if (this.#bars.length <= this.#maxBars) {
      return 0;
    }
    const overflow = this.#bars.length - this.#maxBars;
    this.#bars.splice(0, overflow);
    return overflow;
  }

  #hasSeenEventId(key: string): boolean {
    return this.#seenEventIds.has(key);
  }

  #recordEventId(key: string): void {
    this.#seenEventIds.add(key);
    // O(1) amortized FIFO eviction using JS Set insertion order (eliminates O(N) Array.shift)
    if (this.#seenEventIds.size > this.#maxSeenEventIds) {
      const oldest = this.#seenEventIds.values().next().value;
      if (oldest !== undefined) {
        this.#seenEventIds.delete(oldest);
      }
    }
  }
}
