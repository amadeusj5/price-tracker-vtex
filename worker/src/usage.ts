import type { Env } from './env';
import type { HistoryQuery } from './resolve';

export type SearchSource = 'landing' | 'extension' | 'other';

/** Where a request came from, by its Origin header only: nothing that identifies the person. */
export function searchSource(request: Request, landingOrigin: string | undefined): SearchSource {
  const origin = request.headers.get('Origin') ?? '';
  if (origin.startsWith('chrome-extension://')) return 'extension';
  if (landingOrigin && origin === landingOrigin) return 'landing';
  return 'other';
}

const MAX_PRODUCT_LENGTH = 120;

/** The SKU id, or the URL slug when the request has none: never the full URL, whose query may carry personal data. */
export function productOf(query: HistoryQuery): string {
  const product = query.kind === 'sku' ? query.skuId : (query.skuId ?? query.slug);
  return product.slice(0, MAX_PRODUCT_LENGTH);
}

/**
 * One data point per history request: source, store, whether the product had a history, and the product.
 * Counted before the edge cache, so cached answers count too. Without the binding (tests, local) it does nothing.
 */
export function countSearch(env: Env, request: Request, query: HistoryQuery, status: number): void {
  if (!env.SEARCHES) return;
  const outcome = status === 200 ? 'found' : status === 404 ? 'not_tracked' : 'error';
  env.SEARCHES.writeDataPoint({
    blobs: [searchSource(request, env.LANDING_ORIGIN), query.store.key, outcome, query.kind, productOf(query)],
    indexes: [query.store.key],
  });
}
