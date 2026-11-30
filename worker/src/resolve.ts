import { invalidParams, MESSAGES, unsupportedStore } from './errors';
import { storeByHost, storeByKey, type StoreConfig } from './stores';

const SKU_PATTERN = /^\d{1,20}$/;
const PRODUCT_PATH = /^\/(.+?)\/p\/?$/;

export interface ResolvedUrl {
  storeKey: string;
  slug: string;
  skuId: string | null;
}

export type HistoryQuery =
  | { kind: 'sku'; store: StoreConfig; skuId: string }
  | { kind: 'url'; store: StoreConfig; slug: string; skuId: string | null };

/** 00 §7: canonical SKU is the VTEX itemId without leading zeros (but "0" stays "0"). */
export function canonicalSkuId(value: string): string | null {
  if (!SKU_PATTERN.test(value)) return null;
  return value.replace(/^0+(?=\d)/, '');
}

export function resolveProductUrl(rawUrl: string): ResolvedUrl {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw invalidParams(MESSAGES.invalidUrl);
  }
  if (url.protocol !== 'https:') {
    throw invalidParams(MESSAGES.httpsOnly);
  }

  const store = storeByHost(url.hostname);
  if (store === undefined) {
    throw unsupportedStore();
  }

  const pathMatch = PRODUCT_PATH.exec(url.pathname);
  if (pathMatch === null) {
    throw invalidParams(MESSAGES.notProductPage);
  }

  let slug: string;
  try {
    slug = decodeURIComponent(pathMatch[1]).toLowerCase();
  } catch {
    throw invalidParams(MESSAGES.invalidUrl);
  }

  const rawSkuId = url.searchParams.get('skuId');
  const skuId = rawSkuId === null ? null : canonicalSkuId(rawSkuId);

  return { storeKey: store.key, slug, skuId };
}

export function parseHistoryQuery(params: URLSearchParams): HistoryQuery {
  const hasUrl = params.has('url');
  const hasStore = params.has('store');
  const hasSku = params.has('sku');

  if (hasUrl && (hasStore || hasSku)) throw invalidParams();

  if (hasUrl) {
    const resolved = resolveProductUrl(params.get('url') ?? '');
    const store = storeByKey(resolved.storeKey);
    if (store === undefined) throw unsupportedStore();
    return { kind: 'url', store, slug: resolved.slug, skuId: resolved.skuId };
  }

  if (!hasStore || !hasSku) throw invalidParams();

  const store = storeByKey(params.get('store') ?? '');
  if (store === undefined) throw unsupportedStore();

  const skuId = canonicalSkuId(params.get('sku') ?? '');
  if (skuId === null) throw invalidParams(MESSAGES.invalidSku);

  return { kind: 'sku', store, skuId };
}

/**
 * Only the parts that change the answer go into the key, so tracking params (utm_*),
 * fragments and www/non-www variants of the same product share one cache entry.
 */
export function historyCacheKey(origin: string, query: HistoryQuery): string {
  const key = new URL('/v1/history', origin);
  if (query.kind === 'sku') {
    key.searchParams.set('sku', query.skuId);
    key.searchParams.set('store', query.store.key);
    return key.toString();
  }

  const productUrl = new URL(`/${encodeURIComponent(query.slug)}/p`, query.store.base_url);
  if (query.skuId !== null) {
    productUrl.searchParams.set('skuId', query.skuId);
  }
  key.searchParams.set('url', productUrl.toString());
  return key.toString();
}
