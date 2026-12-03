// Reads the two Cloudflare analytics the dashboard shows: search counts the API Worker writes to
// Analytics Engine (worker/src/usage.ts) and page views of the landing from Web Analytics.
import type { SearchStats, VisitStats } from './types';

export interface CloudflareConfig {
  accountId: string;
  token: string;
}

// Same dataset as the SEARCHES binding in worker/wrangler.toml.
const SEARCH_DATASET = 'price_tracker_searches';
// Nicaragua is UTC−6 all year: days on the dashboard are its calendar days.
const MANAGUA_OFFSET_HOURS = 6;

export class CloudflareApiError extends Error {}

function headers(config: CloudflareConfig): Record<string, string> {
  return { Authorization: `Bearer ${config.token}`, 'User-Agent': 'price-tracker-vtex-admin' };
}

async function sqlQuery<T>(config: CloudflareConfig, query: string, fetcher: typeof fetch): Promise<T[]> {
  const response = await fetcher(`https://api.cloudflare.com/client/v4/accounts/${config.accountId}/analytics_engine/sql`, {
    method: 'POST',
    headers: headers(config),
    body: `${query} FORMAT JSON`,
  });
  const text = await response.text();
  if (!response.ok) throw new CloudflareApiError(`Analytics Engine ${response.status}: ${text.slice(0, 300)}`);
  return (JSON.parse(text) as { data: T[] }).data;
}

// The SQL API takes no parameters: a store key is written into the query, so only this shape is let in.
const STORE_KEY = /^[a-z0-9_]+$/;

/** Analytics Engine samples under load: every row stands for _sample_interval data points. */
export async function searchStats(
  config: CloudflareConfig,
  days: number,
  topLimit: number,
  fetcher: typeof fetch = fetch,
  store: string | null = null,
): Promise<SearchStats> {
  if (store !== null && !STORE_KEY.test(store)) throw new CloudflareApiError(`Not a store key: ${store.slice(0, 40)}`);
  const storeClause = store === null ? '' : ` AND blob2 = '${store}'`;
  const since = `timestamp > NOW() - INTERVAL '${days}' DAY${storeClause}`;
  const [daily, outcomes, top] = await Promise.all([
    sqlQuery<{ day: string; source: string; searches: string | number }>(
      config,
      `SELECT toStartOfInterval(timestamp - INTERVAL '${MANAGUA_OFFSET_HOURS}' HOUR, INTERVAL '1' DAY) AS day, blob1 AS source, SUM(_sample_interval) AS searches
       FROM ${SEARCH_DATASET} WHERE ${since} GROUP BY day, source ORDER BY day`,
      fetcher,
    ),
    sqlQuery<{ outcome: string; searches: string | number }>(
      config,
      `SELECT blob3 AS outcome, SUM(_sample_interval) AS searches FROM ${SEARCH_DATASET} WHERE ${since} GROUP BY outcome`,
      fetcher,
    ),
    sqlQuery<{ store: string; product: string; searches: string | number }>(
      config,
      `SELECT blob2 AS store, blob5 AS product, SUM(_sample_interval) AS searches
       FROM ${SEARCH_DATASET} WHERE ${since} GROUP BY store, product ORDER BY searches DESC LIMIT ${topLimit}`,
      fetcher,
    ),
  ]);

  return {
    days,
    daily: daily.map((row) => ({ day: String(row.day).slice(0, 10), source: row.source, searches: Number(row.searches) })),
    outcomes: Object.fromEntries(outcomes.map((row) => [row.outcome, Number(row.searches)])),
    top: top.map((row) => ({ storeKey: row.store, product: row.product, searches: Number(row.searches), name: null })),
  };
}

const VISITS_QUERY = `
query Visits($accountTag: string!, $filter: AccountRumPageloadEventsAdaptiveGroupsFilter_InputObject!, $vitalsFilter: AccountRumWebVitalsEventsAdaptiveGroupsFilter_InputObject!) {
  viewer {
    accounts(filter: { accountTag: $accountTag }) {
      daily: rumPageloadEventsAdaptiveGroups(limit: 100, filter: $filter, orderBy: [date_ASC]) {
        count
        sum { visits }
        dimensions { date }
      }
      countries: rumPageloadEventsAdaptiveGroups(limit: 5, filter: $filter, orderBy: [count_DESC]) {
        count
        dimensions { countryName }
      }
      referers: rumPageloadEventsAdaptiveGroups(limit: 5, filter: $filter, orderBy: [count_DESC]) {
        count
        dimensions { refererHost }
      }
      vitals: rumWebVitalsEventsAdaptiveGroups(limit: 1, filter: $vitalsFilter) {
        quantiles { largestContentfulPaintP75 interactionToNextPaintP75 cumulativeLayoutShiftP75 }
      }
    }
  }
}`;

interface VisitsResponse {
  data?: {
    viewer: {
      accounts: {
        daily: { count: number; sum: { visits: number }; dimensions: { date: string } }[];
        countries: { count: number; dimensions: { countryName: string } }[];
        referers: { count: number; dimensions: { refererHost: string } }[];
        vitals: { quantiles: { largestContentfulPaintP75: number | null; interactionToNextPaintP75: number | null; cumulativeLayoutShiftP75: number | null } }[];
      }[];
    };
  } | null;
  errors?: { message: string }[] | null;
}

export async function visitStats(config: CloudflareConfig, siteTag: string, days: number, now: Date, fetcher: typeof fetch = fetch): Promise<VisitStats> {
  const since = new Date(now.getTime() - days * 86_400_000).toISOString();
  const filter = { siteTag, datetime_geq: since, datetime_leq: now.toISOString() };
  const response = await fetcher('https://api.cloudflare.com/client/v4/graphql', {
    method: 'POST',
    headers: { ...headers(config), 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: VISITS_QUERY, variables: { accountTag: config.accountId, filter, vitalsFilter: filter } }),
  });
  const text = await response.text();
  if (!response.ok) throw new CloudflareApiError(`Web Analytics ${response.status}: ${text.slice(0, 300)}`);
  const body = JSON.parse(text) as VisitsResponse;
  if (body.errors && body.errors.length > 0) throw new CloudflareApiError(`Web Analytics: ${body.errors.map((error) => error.message).join('; ').slice(0, 300)}`);
  const account = body.data?.viewer.accounts[0];
  if (!account) throw new CloudflareApiError('Web Analytics: no account in the answer');

  const vitals = account.vitals[0]?.quantiles;
  return {
    days,
    daily: account.daily.map((row) => ({ day: row.dimensions.date, pageViews: row.count, visits: row.sum.visits })),
    countries: account.countries.map((row) => ({ name: row.dimensions.countryName, pageViews: row.count })),
    referers: account.referers.map((row) => ({ host: row.dimensions.refererHost, pageViews: row.count })),
    vitals: {
      lcp: vitals?.largestContentfulPaintP75 ?? null,
      inp: vitals?.interactionToNextPaintP75 ?? null,
      cls: vitals?.cumulativeLayoutShiftP75 ?? null,
    },
  };
}
