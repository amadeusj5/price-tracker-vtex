import type { ApiErrorResponse, HistoryResponse } from '@price-tracker-vtex/widget';
import type { HistoryRequest, HistoryResult } from '../messages';

// Same as the API's browser cache: the Worker already serves each run's data from its edge cache.
export const OK_TTL_MS = 60 * 1000;
export const NOT_TRACKED_TTL_MS = 60 * 1000;
export const TIMEOUT_MS = 8000;

export interface CacheStore {
  get(key: string): Promise<CacheEntry | undefined>;
  set(key: string, entry: CacheEntry): Promise<void>;
}

export interface CacheEntry {
  expiresAt: number;
  result: HistoryResult;
}

export interface HistoryDeps {
  apiBaseUrl: string;
  cache: CacheStore;
  fetch: typeof fetch;
  now?: () => number;
}

export function historyUrl(apiBaseUrl: string, request: HistoryRequest): string {
  const base = apiBaseUrl.replace(/\/+$/, '');
  const params = request.skuId
    ? new URLSearchParams({ store: request.storeKey, sku: request.skuId })
    : new URLSearchParams({ url: request.url });
  return `${base}/v1/history?${params.toString()}`;
}

export function cacheKey(request: HistoryRequest): string {
  return `${request.storeKey}:${request.skuId ?? slugOf(request.url)}`;
}

function slugOf(url: string): string {
  try {
    return new URL(url).pathname.replace(/\/p\/?$/, '').replace(/^\/+/, '');
  } catch {
    return url;
  }
}

/** Only successful answers and not_tracked_yet are cached; errors are retried on the next request. */
export async function getHistory(request: HistoryRequest, deps: HistoryDeps): Promise<HistoryResult> {
  const now = deps.now ?? Date.now;
  const key = cacheKey(request);
  const cached = await deps.cache.get(key).catch(() => undefined);
  if (cached && cached.expiresAt > now()) return cached.result;

  const result = await fetchHistory(request, deps);
  const ttl = result.status === 'ok' ? OK_TTL_MS : result.status === 'not_tracked_yet' ? NOT_TRACKED_TTL_MS : 0;
  if (ttl > 0) await deps.cache.set(key, { expiresAt: now() + ttl, result }).catch(() => undefined);
  return result;
}

async function fetchHistory(request: HistoryRequest, deps: HistoryDeps): Promise<HistoryResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await deps.fetch(historyUrl(deps.apiBaseUrl, request), {
      signal: controller.signal,
      credentials: 'omit',
      headers: { Accept: 'application/json' },
    });
    const body = (await response.json().catch(() => null)) as HistoryResponse | ApiErrorResponse | null;
    if (response.ok && body && 'series' in body) return { status: 'ok', data: body };
    if (response.status === 404 && body && 'error' in body && body.error.code === 'not_tracked_yet') {
      return { status: 'not_tracked_yet' };
    }
    const code = body && 'error' in body ? body.error.code : `http_${response.status}`;
    return { status: 'error', error: code };
  } catch (error) {
    return { status: 'error', error: controller.signal.aborted ? 'timeout' : 'network' };
  } finally {
    clearTimeout(timer);
  }
}

/** chrome.storage.session: cleared when the browser closes, never synced. */
export function sessionCache(): CacheStore {
  return {
    async get(key) {
      const stored = await chrome.storage.session.get(key);
      return stored[key] as CacheEntry | undefined;
    },
    async set(key, entry) {
      await chrome.storage.session.set({ [key]: entry });
    },
  };
}
