import { ACCESS_TOKEN_HEADER, isValidTeamDomain, verifyAccessToken, type AccessConfig } from './access';
import { cached } from './cache';
import { connect } from './db';
import type { Env } from './env';
import { searchStats, visitStats } from './analytics';
import { collectRuns } from './github';
import { biggestMovers, countRuns, dailyChanges, productNames, recentRuns, runsSummary, storeSummaries } from './queries';
import { collectSchedule } from './schedule';
import { STORES } from './stores.generated';

// The page loads only its own files; data comes from /api on the same origin.
const SECURITY_HEADERS: Record<string, string> = {
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  // Everything here is private: never kept by a shared cache.
  'Cache-Control': 'private, no-store',
};

function withSecurityHeaders(response: Response): Response {
  const secured = new Response(response.body, response);
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) secured.headers.set(name, value);
  return secured;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

const CHANGE_DAYS = [7, 30, 90];
const MOVERS_LIMIT = 6;
const RUNS_PAGE_SIZE = 10;
const GITHUB_PAGE_SIZE = 6;
const ANALYTICS_DAYS = 30;
const TOP_SEARCHED = 6;
// GitHub's API serves at most 1000 results per listing.
const MAX_PAGE = 50;

/** A 1-based page number from ?page=, or null when it is not one. */
function pageOf(url: URL): number | null {
  const page = Number(url.searchParams.get('page') ?? '1');
  return Number.isInteger(page) && page >= 1 && page <= MAX_PAGE ? page : null;
}

/** An analytics card never fails the request: an API error becomes a message on that card. */
async function analyticsAnswer<T>(produce: () => Promise<T>): Promise<{ configured: true; stats: T } | { configured: true; error: string }> {
  try {
    return { configured: true, stats: await produce() };
  } catch (error) {
    console.error('analytics error', error);
    return { configured: true, error: error instanceof Error ? error.message : String(error) };
  }
}

const STORE_KEYS = new Set<string>(STORES.map((store) => store.key));

/** ?store= as one of config/stores.yaml, null for every store, or undefined when it is not a known store. */
function storeOf(url: URL): string | null | undefined {
  const store = url.searchParams.get('store');
  if (store === null || store === '') return null;
  return STORE_KEYS.has(store) ? store : undefined;
}

/** Cache key suffix: one entry per store and one for all of them. */
const storeSuffix = (store: string | null) => store ?? 'all';

type DataRoute = (env: Env, url: URL) => { cacheKey: string; produce: () => Promise<unknown> } | null;

const DATA_ROUTES: Record<string, DataRoute> = {
  '/api/stores': (env) => ({ cacheKey: 'stores', produce: () => storeSummaries(connect(env)) }),
  '/api/changes': (env, url) => {
    const days = Number(url.searchParams.get('days') ?? '30');
    const store = storeOf(url);
    if (!CHANGE_DAYS.includes(days) || store === undefined) return null;
    return {
      cacheKey: `changes:${days}:${storeSuffix(store)}`,
      produce: async () => {
        const sql = connect(env);
        return { daily: await dailyChanges(sql, days, store), movers: await biggestMovers(sql, days, MOVERS_LIMIT, store) };
      },
    };
  },
  '/api/runs': (env, url) => {
    const page = pageOf(url);
    const store = storeOf(url);
    if (page === null || store === undefined) return null;
    return {
      cacheKey: `runs:${page}:${storeSuffix(store)}`,
      produce: async () => {
        const sql = connect(env);
        const [summary, total, runs] = await Promise.all([
          runsSummary(sql, store),
          countRuns(sql, store),
          recentRuns(sql, RUNS_PAGE_SIZE, (page - 1) * RUNS_PAGE_SIZE, store),
        ]);
        return { summary, total, runs, page, pageSize: RUNS_PAGE_SIZE };
      },
    };
  },
  '/api/searches': (env, url) => {
    const store = storeOf(url);
    if (store === undefined) return null;
    if (!env.CF_ACCOUNT_ID || !env.CF_API_TOKEN) return { cacheKey: 'searches:unconfigured', produce: async () => ({ configured: false }) };
    const config = { accountId: env.CF_ACCOUNT_ID, token: env.CF_API_TOKEN };
    return {
      cacheKey: `searches:${storeSuffix(store)}`,
      produce: () =>
        analyticsAnswer(async () => {
          const stats = await searchStats(config, ANALYTICS_DAYS, TOP_SEARCHED, fetch, store);
          const names = await productNames(connect(env), stats.top);
          return { ...stats, top: stats.top.map((item) => ({ ...item, name: names.get(`${item.storeKey}:${item.product}`) ?? null })) };
        }),
    };
  },
  '/api/visits': (env) => {
    if (!env.CF_ACCOUNT_ID || !env.CF_API_TOKEN || !env.WEB_ANALYTICS_SITE_TAG) {
      return { cacheKey: 'visits:unconfigured', produce: async () => ({ configured: false }) };
    }
    const config = { accountId: env.CF_ACCOUNT_ID, token: env.CF_API_TOKEN };
    const siteTag = env.WEB_ANALYTICS_SITE_TAG;
    return { cacheKey: 'visits', produce: () => analyticsAnswer(() => visitStats(config, siteTag, ANALYTICS_DAYS, new Date())) };
  },
  '/api/github-runs': (env, url) => {
    const page = pageOf(url);
    const store = storeOf(url);
    if (page === null || store === undefined) return null;
    if (!env.GITHUB_TOKEN || !env.GITHUB_REPO || !env.COLLECT_WORKFLOW) {
      return { cacheKey: 'github:unconfigured', produce: async () => ({ configured: false, runs: [], page, pageSize: GITHUB_PAGE_SIZE, total: 0 }) };
    }
    const config = { token: env.GITHUB_TOKEN, repo: env.GITHUB_REPO, workflow: env.COLLECT_WORKFLOW };
    return { cacheKey: `github:${page}:${storeSuffix(store)}`, produce: () => collectRuns(config, page, GITHUB_PAGE_SIZE, fetch, store) };
  },
};

function plainResponse(text: string, status: number): Response {
  return new Response(text, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}

function accessConfig(env: Env): AccessConfig | null {
  if (!env.ACCESS_TEAM_DOMAIN || !env.ACCESS_AUD || !isValidTeamDomain(env.ACCESS_TEAM_DOMAIN)) return null;
  return { teamDomain: env.ACCESS_TEAM_DOMAIN, audience: env.ACCESS_AUD };
}

export async function handleRequest(request: Request, env: Env, fetcher: typeof fetch = fetch, now: number = Date.now()): Promise<Response> {
  // Fails closed: without its Access settings the Worker serves nothing.
  const config = accessConfig(env);
  if (config === null) return plainResponse('Admin is not configured.', 503);

  const identity = await verifyAccessToken(request.headers.get(ACCESS_TOKEN_HEADER), config, fetcher, now);
  if (identity === null) return plainResponse('Forbidden.', 403);

  if (request.method !== 'GET' && request.method !== 'HEAD') return plainResponse('Method not allowed.', 405);

  const { pathname } = new URL(request.url);
  if (pathname === '/api/me') return jsonResponse({ email: identity.email });

  // Computed from the cron expressions and config/events.yaml: nothing to cache.
  if (pathname === '/api/schedule') return jsonResponse({ data: collectSchedule(new Date(now)), generatedAt: new Date(now).toISOString() });

  const dataRoute = DATA_ROUTES[pathname];
  if (dataRoute) {
    // The database client is only opened when the answer is not cached.
    const route = dataRoute(env, new URL(request.url));
    if (route === null) return jsonResponse({ error: 'bad_request' }, 400);
    const isError = (value: unknown) => typeof value === 'object' && value !== null && 'error' in value;
    const { value, storedAt } = await cached(route.cacheKey, route.produce, now, (value) => !isError(value));
    return jsonResponse({ data: value, generatedAt: new Date(storedAt).toISOString() });
  }
  if (pathname.startsWith('/api/')) return jsonResponse({ error: 'not_found' }, 404);

  return env.ASSETS.fetch(request);
}

export default {
  async fetch(request, env): Promise<Response> {
    try {
      return withSecurityHeaders(await handleRequest(request, env));
    } catch (error) {
      console.error('unhandled error', error);
      return withSecurityHeaders(plainResponse('Internal error.', 500));
    }
  },
} satisfies ExportedHandler<Env>;
