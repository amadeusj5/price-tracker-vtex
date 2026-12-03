import type { Sql } from './db';
import type { DailyChanges, PriceMover, RunRow, RunsSummary, StoreSummary } from './types';

// Every store is in Nicaragua today (config/stores.yaml); days on the dashboard are its calendar days.
export const DASHBOARD_TIMEZONE = 'America/Managua';

// A SKU counts as stale when the collector has not checked it for this long, though it is still active.
const STALE_AFTER = '24 hours';

// A change is a price event whose price differs from the SKU's previous event. The first event of a
// SKU, and events where only list_price or availability changed, are not changes.
/** `AND <column> = store` when a store is picked, nothing for every store. */
function storeFilter(sql: Sql, column: string, store: string | null) {
  return store === null ? sql`` : sql`AND ${sql(column)} = ${store}`;
}

function changesSince(sql: Sql, days: number, store: string | null) {
  return sql`
    SELECT k.store_key, k.name AS sku_name, k.sku_id, pr.link_text, st.base_url,
           e.observed_at, e.price::float8 AS price, prev.price::float8 AS previous_price
    FROM price_events e
    JOIN skus k ON k.id = e.sku_fk
    JOIN products pr ON pr.id = k.product_fk
    JOIN stores st ON st.key = k.store_key
    JOIN LATERAL (
      SELECT p.price FROM price_events p
      WHERE p.sku_fk = e.sku_fk AND p.observed_at < e.observed_at
      ORDER BY p.observed_at DESC
      LIMIT 1
    ) prev ON TRUE
    WHERE e.observed_at >= now() - make_interval(days => ${days})
      AND e.price <> prev.price
      ${storeFilter(sql, 'k.store_key', store)}
  `;
}

export async function storeSummaries(sql: Sql): Promise<StoreSummary[]> {
  const rows = await sql`
    WITH changes AS (${changesSince(sql, 7, null)})
    SELECT
      s.key,
      s.name,
      (SELECT count(*)::int FROM products p WHERE p.store_key = s.key AND p.active) AS products_active,
      (SELECT count(*)::int FROM skus k WHERE k.store_key = s.key AND k.active) AS skus_active,
      (SELECT count(*)::int FROM products p WHERE p.store_key = s.key AND p.first_seen_at >= now() - interval '7 days') AS products_new_7d,
      (SELECT count(*)::int FROM changes c WHERE c.store_key = s.key AND c.price < c.previous_price) AS price_drops_7d,
      (SELECT count(*)::int FROM changes c WHERE c.store_key = s.key AND c.price > c.previous_price) AS price_rises_7d,
      (SELECT count(*)::int FROM skus k
        WHERE k.store_key = s.key AND k.active AND k.last_checked_at < now() - ${STALE_AFTER}::interval) AS skus_stale,
      last_run.status AS last_status,
      last_run.started_at AS last_started_at,
      last_run.finished_at AS last_finished_at
    FROM stores s
    LEFT JOIN LATERAL (
      SELECT r.status, r.started_at, r.finished_at FROM collector_runs r
      WHERE r.store_key = s.key
      ORDER BY r.started_at DESC
      LIMIT 1
    ) last_run ON TRUE
    WHERE s.active
    ORDER BY s.key
  `;

  return rows.map((row) => ({
    key: row.key,
    name: row.name,
    productsActive: row.products_active,
    skusActive: row.skus_active,
    productsNew7d: row.products_new_7d,
    priceDrops7d: row.price_drops_7d,
    priceRises7d: row.price_rises_7d,
    skusStale: row.skus_stale,
    lastRun: row.last_status
      ? {
          status: row.last_status,
          startedAt: new Date(row.last_started_at).toISOString(),
          finishedAt: row.last_finished_at ? new Date(row.last_finished_at).toISOString() : null,
        }
      : null,
  }));
}

export async function dailyChanges(sql: Sql, days: number, store: string | null = null): Promise<DailyChanges[]> {
  const rows = await sql`
    WITH changes AS (${changesSince(sql, days, store)}),
    days AS (
      SELECT generate_series(
        (now() AT TIME ZONE ${DASHBOARD_TIMEZONE})::date - (${days} - 1),
        (now() AT TIME ZONE ${DASHBOARD_TIMEZONE})::date,
        interval '1 day'
      )::date AS day
    )
    SELECT
      to_char(d.day, 'YYYY-MM-DD') AS day,
      count(*) FILTER (WHERE c.price < c.previous_price)::int AS drops,
      count(*) FILTER (WHERE c.price > c.previous_price)::int AS rises
    FROM days d
    LEFT JOIN changes c ON (c.observed_at AT TIME ZONE ${DASHBOARD_TIMEZONE})::date = d.day
    GROUP BY d.day
    ORDER BY d.day
  `;
  return rows.map((row) => ({ day: row.day, drops: row.drops, rises: row.rises }));
}

/** The SKU's page at its store, as the API builds it (worker/src/history.ts), with ?skuId= so a variant opens as itself. */
export function productUrl(baseUrl: string, linkText: string, skuId: string): string {
  return `${baseUrl.replace(/\/+$/, '')}/${encodeURIComponent(linkText)}/p?skuId=${encodeURIComponent(skuId)}`;
}

export async function biggestMovers(sql: Sql, days: number, limit: number, store: string | null = null): Promise<PriceMover[]> {
  const rows = await sql`
    WITH changes AS (${changesSince(sql, days, store)})
    SELECT store_key, sku_name, sku_id, link_text, base_url, previous_price, price, observed_at,
           (price - previous_price) / previous_price AS change
    FROM changes
    WHERE previous_price > 0
    ORDER BY abs((price - previous_price) / previous_price) DESC, observed_at DESC
    LIMIT ${limit}
  `;
  return rows.map((row) => ({
    storeKey: row.store_key,
    skuName: row.sku_name,
    url: productUrl(row.base_url, row.link_text, row.sku_id),
    previousPrice: row.previous_price,
    price: row.price,
    change: row.change,
    observedAt: new Date(row.observed_at).toISOString(),
  }));
}

export async function countRuns(sql: Sql, store: string | null = null): Promise<number> {
  const [row] = await sql`SELECT count(*)::int AS total FROM collector_runs WHERE TRUE ${storeFilter(sql, 'store_key', store)}`;
  return row.total;
}

export async function recentRuns(sql: Sql, limit: number, offset = 0, store: string | null = null): Promise<RunRow[]> {
  const rows = await sql`
    SELECT id::int, store_key, status, started_at, finished_at, categories_ok, categories_fail,
           products_seen, skus_seen, events_written, jsonb_array_length(errors) AS error_count
    FROM collector_runs
    WHERE TRUE ${storeFilter(sql, 'store_key', store)}
    ORDER BY started_at DESC, id DESC
    LIMIT ${limit} OFFSET ${offset}
  `;
  return rows.map((row) => ({
    id: row.id,
    storeKey: row.store_key,
    status: row.status,
    startedAt: new Date(row.started_at).toISOString(),
    finishedAt: row.finished_at ? new Date(row.finished_at).toISOString() : null,
    categoriesOk: row.categories_ok,
    categoriesFail: row.categories_fail,
    productsSeen: row.products_seen,
    skusSeen: row.skus_seen,
    eventsWritten: row.events_written,
    errorCount: row.error_count,
  }));
}

export async function runsSummary(sql: Sql, store: string | null = null): Promise<RunsSummary> {
  const [row] = await sql`
    SELECT
      count(*)::int AS finished,
      count(*) FILTER (WHERE status = 'success')::int AS successful,
      avg(extract(epoch FROM finished_at - started_at))::float8 AS average_seconds
    FROM collector_runs
    WHERE finished_at IS NOT NULL AND started_at >= now() - interval '7 days'
      ${storeFilter(sql, 'store_key', store)}
  `;
  return {
    finished7d: row.finished,
    successful7d: row.successful,
    averageDurationSeconds7d: row.average_seconds === null ? null : Math.round(row.average_seconds),
  };
}

/**
 * Names for the products the API logged: the search kept the SKU id, or the URL slug when the link
 * had no skuId (worker/src/usage.ts). Unknown ones are left out.
 */
export async function productNames(sql: Sql, products: { storeKey: string; product: string }[]): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  if (products.length === 0) return names;
  // Sent as JSON: with fetch_types off (db.ts) postgres.js does not serialize arrays.
  const wanted = JSON.stringify(products.map((item) => ({ store_key: item.storeKey, product: item.product })));
  const rows = await sql`
    WITH wanted AS (SELECT * FROM jsonb_to_recordset(${wanted}::text::jsonb) AS w(store_key text, product text))
    SELECT w.store_key, w.product, COALESCE(k.name, p.name) AS name
    FROM wanted w
    LEFT JOIN skus k ON k.store_key = w.store_key AND k.sku_id = w.product
    LEFT JOIN products p ON p.store_key = w.store_key AND p.link_text = w.product
    WHERE COALESCE(k.name, p.name) IS NOT NULL
  `;
  for (const row of rows) names.set(`${row.store_key}:${row.product}`, row.name);
  return names;
}
