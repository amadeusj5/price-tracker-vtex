import type { HistoryResponse } from '@price-tracker-ni/widget';
import type { StoreKey } from './stores.generated';

export interface HistoryRequest {
  type: 'history';
  url: string;
  storeKey: StoreKey;
  skuId: string | null;
}

export type HistoryResult =
  | { status: 'ok'; data: HistoryResponse }
  | { status: 'not_tracked_yet' }
  | { status: 'error'; error: string };
