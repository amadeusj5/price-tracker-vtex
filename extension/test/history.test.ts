import { afterEach, describe, expect, it, vi } from 'vitest';
import { HISTORY_FIXTURES } from '@price-tracker-vtex/widget/fixtures';
import {
  cacheKey,
  getHistory,
  historyUrl,
  NOT_TRACKED_TTL_MS,
  OK_TTL_MS,
  TIMEOUT_MS,
  type CacheEntry,
  type CacheStore,
} from '../src/background/history';
import type { HistoryRequest } from '../src/messages';

const API = 'https://api.example.test';
const bySku: HistoryRequest = {
  type: 'history',
  url: 'https://www.sinsa.com.ni/cemento-gris-canal-425kgs-100397771/p',
  storeKey: 'sinsa_ni',
  skuId: '100397771',
};
const byUrl: HistoryRequest = {
  type: 'history',
  url: 'https://ni.siman.com/frag-happy-w-100ml-421786/p?skuId=2003926',
  storeKey: 'siman_ni',
  skuId: null,
};

function memoryCache(): CacheStore & { entries: Map<string, CacheEntry> } {
  const entries = new Map<string, CacheEntry>();
  return {
    entries,
    get: async (key) => entries.get(key),
    set: async (key, entry) => void entries.set(key, entry),
  };
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

const NOT_TRACKED = { error: { code: 'not_tracked_yet', message: 'Este producto todavía no está en nuestro historial.' } };

afterEach(() => {
  vi.useRealTimers();
});

describe('historyUrl', () => {
  it('asks by store and SKU when the SKU is known', () => {
    expect(historyUrl(`${API}/`, bySku)).toBe(`${API}/v1/history?store=sinsa_ni&sku=100397771`);
  });

  it('sends the encoded page URL otherwise', () => {
    expect(historyUrl(API, byUrl)).toBe(
      `${API}/v1/history?url=https%3A%2F%2Fni.siman.com%2Ffrag-happy-w-100ml-421786%2Fp%3FskuId%3D2003926`,
    );
  });
});

describe('cacheKey', () => {
  it('uses the SKU, or the slug when the SKU is unknown', () => {
    expect(cacheKey(bySku)).toBe('sinsa_ni:100397771');
    expect(cacheKey(byUrl)).toBe('siman_ni:frag-happy-w-100ml-421786');
  });
});

describe('getHistory', () => {
  const data = HISTORY_FIXTURES['sinsa-no-variants'];

  it('returns the history and caches it for one hour', async () => {
    const cache = memoryCache();
    const fetch = vi.fn(async () => jsonResponse(200, data));
    const deps = { apiBaseUrl: API, cache, fetch, now: () => 1_000 };

    expect(await getHistory(bySku, deps)).toEqual({ status: 'ok', data });
    expect(cache.entries.get('sinsa_ni:100397771')?.expiresAt).toBe(1_000 + OK_TTL_MS);
    await getHistory(bySku, deps);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('fetches again once the cached entry expires', async () => {
    const cache = memoryCache();
    const fetch = vi.fn(async () => jsonResponse(200, data));
    let now = 0;
    const deps = { apiBaseUrl: API, cache, fetch, now: () => now };
    await getHistory(bySku, deps);
    now = OK_TTL_MS + 1;
    await getHistory(bySku, deps);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('maps 404 not_tracked_yet and caches it for 10 minutes', async () => {
    const cache = memoryCache();
    const fetch = vi.fn(async () => jsonResponse(404, NOT_TRACKED));
    const result = await getHistory(byUrl, { apiBaseUrl: API, cache, fetch, now: () => 0 });
    expect(result).toEqual({ status: 'not_tracked_yet' });
    expect(cache.entries.get('siman_ni:frag-happy-w-100ml-421786')?.expiresAt).toBe(NOT_TRACKED_TTL_MS);
  });

  it.each([
    [500, { error: { code: 'internal', message: 'x' } }, 'internal'],
    [400, { error: { code: 'unsupported_store', message: 'x' } }, 'unsupported_store'],
    [404, { error: { code: 'not_found', message: 'x' } }, 'not_found'],
    [502, '<html>Bad gateway</html>', 'http_502'],
  ])('reports HTTP %s as an error and does not cache it', async (status, body, code) => {
    const cache = memoryCache();
    const fetch = vi.fn(async () =>
      typeof body === 'string' ? new Response(body, { status }) : jsonResponse(status, body),
    );
    expect(await getHistory(bySku, { apiBaseUrl: API, cache, fetch })).toEqual({ status: 'error', error: code });
    expect(cache.entries.size).toBe(0);
  });

  it('reports network failures as errors', async () => {
    const fetch = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    expect(await getHistory(bySku, { apiBaseUrl: API, cache: memoryCache(), fetch })).toEqual({
      status: 'error',
      error: 'network',
    });
  });

  it('gives up after 8 seconds', async () => {
    vi.useFakeTimers();
    const fetch = vi.fn(
      (_url: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        }),
    );
    const pending = getHistory(bySku, { apiBaseUrl: API, cache: memoryCache(), fetch: fetch as typeof globalThis.fetch });
    await vi.advanceTimersByTimeAsync(TIMEOUT_MS);
    expect(await pending).toEqual({ status: 'error', error: 'timeout' });
  });

  it('sends no cookies or credentials', async () => {
    const fetch = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => jsonResponse(200, data));
    await getHistory(bySku, { apiBaseUrl: API, cache: memoryCache(), fetch: fetch as typeof globalThis.fetch });
    expect(fetch.mock.calls[0][1]?.credentials).toBe('omit');
  });
});
