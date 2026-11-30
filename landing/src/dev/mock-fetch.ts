// Mock mode only (`vite --mode mock`): answers GET /v1/history from fixtures/history/*.json
// with the Worker's resolution rules (00 §10), so the landing works before the Worker exists.
import notTrackedYet from '../../../fixtures/history/error-not-tracked-yet.json';
import shortHistory from '../../../fixtures/history/short-history.json';
import simanTwoVariants from '../../../fixtures/history/siman-2-variants.json';
import sinsaNoVariants from '../../../fixtures/history/sinsa-no-variants.json';
import statsNull from '../../../fixtures/history/stats-null.json';
import withGaps from '../../../fixtures/history/with-gaps.json';
import type { HistoryResponse } from '../../../packages/widget/src/types';
import { parseProductUrl } from '../parse-url';

const HISTORIES = [sinsaNoVariants, simanTwoVariants, shortHistory, statsNull, withGaps] as HistoryResponse[];

// Simán's 100 ml SKU (position 0) lives in short-history.json; its 50 ml sibling in siman-2-variants.json.
const DEFAULT_SKU_BY_SLUG: Record<string, string> = {
  'frag-happy-w-100ml-421786': '2003940',
};

// Slugs that simulate failures, e.g. https://www.sinsa.com.ni/mock-500/p
const FAILING_SLUGS: Record<string, 'server' | 'network'> = {
  'mock-500': 'server',
  'mock-red': 'network',
};

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

function slugOf(productUrl: string): string {
  return new URL(productUrl).pathname.replace(/^\//, '').replace(/\/p\/?$/, '').toLowerCase();
}

function findBySku(storeKey: string, skuId: string): HistoryResponse | undefined {
  return HISTORIES.find((history) => history.store.key === storeKey && history.sku.sku_id === skuId);
}

function resolve(params: URLSearchParams): Response {
  const rawUrl = params.get('url');
  if (rawUrl !== null) {
    const parsed = parseProductUrl(rawUrl);
    if (!parsed.ok) {
      const code = parsed.error === 'unsupported_store' ? 'unsupported_store' : 'invalid_params';
      return json(400, { error: { code, message: 'Solicitud no válida.' } });
    }
    const slug = slugOf(parsed.url);
    const failing = FAILING_SLUGS[slug];
    if (failing === 'server') return json(500, { error: { code: 'internal', message: 'Error interno.' } });
    if (failing === 'network') throw new TypeError('Failed to fetch');

    const requestedSku = new URL(parsed.url).searchParams.get('skuId') ?? DEFAULT_SKU_BY_SLUG[slug];
    const match = HISTORIES.find(
      (history) =>
        history.store.key === parsed.storeKey &&
        slugOf(history.product.url) === slug &&
        (requestedSku === undefined || history.sku.sku_id === requestedSku),
    );
    return match ? json(200, match) : json(404, notTrackedYet);
  }

  const store = params.get('store');
  const sku = params.get('sku');
  if (store === null || sku === null) {
    return json(400, { error: { code: 'invalid_params', message: 'Solicitud no válida.' } });
  }
  const match = findBySku(store, sku);
  return match ? json(200, match) : json(404, notTrackedYet);
}

export function createMockFetch(latencyMs: number): typeof fetch {
  return async (input) => {
    const requestUrl = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    await new Promise((done) => setTimeout(done, latencyMs));
    if (requestUrl.pathname !== '/v1/history') {
      return json(404, { error: { code: 'not_found', message: 'Ruta inexistente.' } });
    }
    return resolve(requestUrl.searchParams);
  };
}

export const mockFetch = createMockFetch(400);
