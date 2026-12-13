import type { ApexChartHandle, ChartSyncController, ChartSyncOptions, Unsubscribe } from './types.ts';

/**
 * Synchronizes visible time ranges and crosshair timestamps across two or more
 * independent `ApexChartHandle` instances using only the public SDK API.
 *
 * - Keeps every chart's price scale and series state strictly independent.
 * - Uses an instance-local re-entrancy guard (zero global shared state, zero recursive loops).
 * - Cleanly detaches all listeners on `destroy()`.
 */
export function createChartSyncController(
  charts: readonly ApexChartHandle[],
  options: ChartSyncOptions = {},
): ChartSyncController {
  const syncTimeRange = options.syncTimeRange ?? true;
  const syncCrosshair = options.syncCrosshair ?? true;

  let enabled = true;
  let destroyed = false;
  let isSyncingRange = false;
  let isSyncingCrosshair = false;

  const unsubscribers: Unsubscribe[] = [];

  for (let i = 0; i < charts.length; i++) {
    const source = charts[i]!;

    if (syncTimeRange) {
      unsubscribers.push(
        source.subscribe('visibleRangeChange', (visible) => {
          if (destroyed || !enabled || isSyncingRange || !visible) return;
          isSyncingRange = true;
          try {
            const range = { fromMs: visible.fromMs, toMs: visible.toMs };
            for (let j = 0; j < charts.length; j++) {
              if (j !== i) {
                charts[j]!.setVisibleRange(range);
              }
            }
          } finally {
            isSyncingRange = false;
          }
        }),
      );
    }

    if (syncCrosshair) {
      unsubscribers.push(
        source.subscribe('crosshairMove', (payload) => {
          if (destroyed || !enabled || isSyncingCrosshair) return;
          isSyncingCrosshair = true;
          try {
            for (let j = 0; j < charts.length; j++) {
              if (j !== i) {
                charts[j]!.setExternalCrosshair(payload.timestampMs);
              }
            }
          } finally {
            isSyncingCrosshair = false;
          }
        }),
      );
    }
  }

  return {
    isEnabled(): boolean {
      return enabled && !destroyed;
    },
    setEnabled(next: boolean): void {
      if (destroyed) return;
      enabled = next;
      if (!enabled) {
        for (let i = 0; i < charts.length; i++) {
          charts[i]!.setExternalCrosshair(null);
        }
      }
    },
    destroy(): void {
      if (destroyed) return;
      destroyed = true;
      enabled = false;
      for (const unsub of unsubscribers) {
        unsub();
      }
      unsubscribers.length = 0;
    },
  };
}
