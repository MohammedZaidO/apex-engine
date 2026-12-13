/**
 * Pointer, touch, wheel, and keyboard interaction controller contract.
 * Emits normalized viewport/crosshair/range intents into src/core/.
 * Implemented in Batch 2-3.
 */
export interface InteractionController {
  attach(element: HTMLElement): void;
  destroy(): void;
}
