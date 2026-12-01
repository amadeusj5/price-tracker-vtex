// Widget options (docs/widget.md). Re-exports the API types.
import type { HistoryResponse } from './api-types';

export * from './api-types';

export type WidgetState = 'loading' | 'ready' | 'not_tracked_yet' | 'error';

export interface WidgetOptions {
  /** Container to mount into; the widget creates its own shadowRoot. */
  host: HTMLElement;
  data: HistoryResponse | null;
  state: WidgetState;
  /** Price read from the live page (extension only). */
  livePrice?: { price: number; listPrice: number };
  /** Landing only: the user picked another variant. */
  onVariantChange?: (skuId: string) => void;
  /** The user pressed "Reintentar" in the error state. */
  onRetry?: () => void;
  /** Defaults to data.store.locale. */
  locale?: string;
  /** Defaults to data.store.timezone. */
  timeZone?: string;
}

export interface WidgetHandle {
  update(o: Partial<WidgetOptions>): void;
  destroy(): void;
}

export type MountWidget = (opts: WidgetOptions) => WidgetHandle;
