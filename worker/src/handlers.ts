import type { HealthResponse } from './contract';
import { connect } from './db';
import type { Env } from './env';
import { notTrackedYet } from './errors';
import { toIsoUtc } from './format';
import { buildHistory } from './history';
import { cacheControlFor, EDGE_CACHE_CONTROL, errorResponse, jsonResponse } from './http';
import { findHealth, findLastSuccess, findSkuById, findSkuByProductUrl, findTimeline, findVariants } from './queries';
import { historyCacheKey, parseHistoryQuery, type HistoryQuery } from './resolve';
import { allStores } from './stores';

/** The cache key for the data as of the latest successful run. */
export function withRevision(cacheKey: string, lastSuccess: Date | null): string {
  const key = new URL(cacheKey);
  key.searchParams.set('rev', lastSuccess ? toIsoUtc(lastSuccess) : 'none');
  return key.toString();
}

function withHeader(response: Response, cacheControl: string): Response {
  const copy = new Response(response.body, response);
  copy.headers.set('Cache-Control', cacheControl);
  return copy;
}

async function cached(
  env: Env,
  ctx: ExecutionContext,
  cacheKey: string,
  storeKey: string | null,
  produce: () => Promise<Response>,
): Promise<Response> {
  const key = withRevision(cacheKey, await findLastSuccess(connect(env), storeKey));
  const cache = caches.default;
  const hit = await cache.match(key);
  if (hit !== undefined) return withHeader(hit, cacheControlFor(hit.status));

  const response = await produce();
  if (response.status === 200 || response.status === 404) {
    ctx.waitUntil(cache.put(key, withHeader(response.clone(), EDGE_CACHE_CONTROL)));
  }
  return response;
}

/** At most 3 queries: the selected SKU, then variants and timeline in parallel. */
async function loadHistory(env: Env, query: HistoryQuery): Promise<Response> {
  // Returned instead of thrown so the 404 is cached like a 200.
  const notTracked = () => errorResponse(notTrackedYet());
  const sql = connect(env);

  const selected =
    query.kind === 'url'
      ? await findSkuByProductUrl(sql, query.store.key, query.slug, query.skuId)
      : await findSkuById(sql, query.store.key, query.skuId);
  if (selected === undefined) {
    return notTracked();
  }

  const variantsPromise = query.store.variants ? findVariants(sql, selected.product_pk) : Promise.resolve([]);
  const [variants, timeline] = await Promise.all([
    variantsPromise,
    findTimeline(sql, selected.sku_pk, query.store.key),
  ]);

  const body = buildHistory({ store: query.store, selected, variants, timeline, now: new Date() });
  if (body === null) {
    return notTracked();
  }
  return jsonResponse(body, 200);
}

async function loadHealth(env: Env): Promise<Response> {
  const rows = await findHealth(connect(env));
  const rowsByKey = new Map(rows.map((row) => [row.key, row]));
  const body: HealthResponse = {
    stores: allStores().map((store) => {
      const row = rowsByKey.get(store.key);
      return {
        key: store.key,
        last_success_at: row?.last_success_at ? toIsoUtc(row.last_success_at) : null,
        skus_active: row?.skus_active ?? 0,
      };
    }),
  };
  return jsonResponse(body, 200);
}

export async function handleHistory(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const requestUrl = new URL(request.url);
  const query = parseHistoryQuery(requestUrl.searchParams);
  const cacheKey = historyCacheKey(requestUrl.origin, query);
  return cached(env, ctx, cacheKey, query.store.key, () => loadHistory(env, query));
}

export async function handleHealth(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const cacheKey = new URL('/v1/health', request.url).toString();
  return cached(env, ctx, cacheKey, null, () => loadHealth(env));
}
