/**
 * APEX Engine — Standalone Public SDK Entry Point
 * Zero application-specific UI, zero runtime dependencies, framework-agnostic.
 */
export * from './api/index.ts';
export * from './core/index.ts';

export {
  MarketFeedManager,
  MarketReplayController,
  computeBackoffDelayMs,
} from './feeds/index.ts';
export type {
  MarketFeedAdapter,
  FeedManagerConfig,
  FeedManagerDiagnostics,
  ReplayFaultScenario,
  ReplaySpeed,
  ReplayState,
} from './feeds/index.ts';
