// Shared contract for agents 02, 03 and 04. Mirrors docs/00-contexto-y-contratos.md §10 and §11 (frozen).
// Timestamps are ISO 8601 UTC strings; money is a plain number in the store's currency.

export type IsoTimestamp = string;
/** "YYYY-MM-DD" */
export type IsoDate = string;

export interface HistoryStore {
  key: string;
  name: string;
  currency: string;
}

export interface HistoryProduct {
  product_id: string;
  name: string;
  brand: string | null;
  url: string;
}

export interface HistorySku {
  sku_id: string;
  name: string;
}

export interface HistoryVariant {
  sku_id: string;
  name: string;
  current_price: number | null;
  available: boolean | null;
}

export interface HistoryCurrent {
  price: number;
  list_price: number;
  available: boolean;
  checked_at: IsoTimestamp;
}

/** Step function: each point holds until the next one. Sorted by `t` ascending. */
export interface HistoryPoint {
  t: IsoTimestamp;
  price: number;
  list_price: number;
  available: boolean;
}

export interface HistoryGap {
  from: IsoTimestamp;
  to: IsoTimestamp;
}

/** Facts only (decision B): never a verdict or label. */
export interface HistoryStats {
  history_days: number;
  median_price_90d: number | null;
  /** (current - median) / median; 0.18 = +18 % */
  pct_vs_median_90d: number | null;
  min_price_all: number | null;
  max_price_all: number | null;
  min_price_90d: number | null;
  /** (current - all-time min) / min */
  pct_vs_min_all: number | null;
  list_price_change_30d: number | null;
  computed_at: IsoTimestamp;
}

export interface HistoryEvent {
  name: string;
  start: IsoDate;
  end: IsoDate;
}

export interface HistoryResponse {
  store: HistoryStore;
  product: HistoryProduct;
  sku: HistorySku;
  /** Empty for stores without variants (SINSA). */
  variants: HistoryVariant[];
  current: HistoryCurrent;
  series: HistoryPoint[];
  gaps: HistoryGap[];
  /** null until price_stats has been computed for this SKU. */
  stats: HistoryStats | null;
  events: HistoryEvent[];
  tracking_since: IsoTimestamp;
  last_price_change_at: IsoTimestamp;
}

export type ApiErrorCode =
  | 'invalid_params'
  | 'unsupported_store'
  | 'not_tracked_yet'
  | 'not_found'
  | 'method_not_allowed'
  | 'internal';

export interface ApiErrorResponse {
  error: {
    code: ApiErrorCode;
    message: string;
  };
}

export interface HealthStore {
  key: string;
  last_success_at: IsoTimestamp | null;
  skus_active: number;
}

export interface HealthResponse {
  stores: HealthStore[];
}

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
  locale?: 'es-NI';
  timeZone?: 'America/Managua';
}

export interface WidgetHandle {
  update(o: Partial<WidgetOptions>): void;
  destroy(): void;
}

export type MountWidget = (opts: WidgetOptions) => WidgetHandle;
