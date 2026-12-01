import type { Sql } from './db';

/** NUMERIC arrives as a string from postgres.js; timestamptz as a Date. */
type Numeric = string | null;

export interface SelectedSkuRow {
  product_pk: string;
  product_id: string;
  link_text: string;
  product_name: string;
  brand: string | null;
  sku_pk: string;
  sku_id: string;
  sku_name: string;
  image_urls: string[];
  current_price: Numeric;
  current_list_price: Numeric;
  current_available: boolean | null;
  last_checked_at: Date;
  stats_computed_at: Date | null;
  history_days: number | null;
  median_price_90d: Numeric;
  pct_vs_median_90d: Numeric;
  min_price_all: Numeric;
  max_price_all: Numeric;
  min_price_90d: Numeric;
  pct_vs_min_all: Numeric;
  list_price_change_30d: Numeric;
}

export interface VariantRow {
  sku_id: string;
  name: string;
  current_price: Numeric;
  current_available: boolean | null;
}

export type TimelineRow =
  | { kind: 'point'; t: Date; t_end: null; price: string; list_price: string; available: boolean }
  | { kind: 'gap'; t: Date; t_end: Date; price: null; list_price: null; available: null }
  | { kind: 'last_success'; t: Date | null; t_end: null; price: null; list_price: null; available: null };

export interface HealthRow {
  key: string;
  last_success_at: Date | null;
  skus_active: number;
}

function selectedSkuColumns(sql: Sql) {
  return sql`
    p.id AS product_pk, p.product_id, p.link_text, p.name AS product_name, p.brand,
    s.id AS sku_pk, s.sku_id, s.name AS sku_name,
    -- As JSON: the client does not parse Postgres arrays (no type fetching through Hyperdrive).
    array_to_json(s.image_urls) AS image_urls,
    s.current_price, s.current_list_price, s.current_available, s.last_checked_at,
    ps.computed_at AS stats_computed_at, ps.history_days, ps.median_price_90d, ps.pct_vs_median_90d,
    ps.min_price_all, ps.max_price_all, ps.min_price_90d, ps.pct_vs_min_all, ps.list_price_change_30d
  `;
}

/** Query 1 (URL form). An unknown skuId falls back to the default variant (position 0). */
export async function findSkuByProductUrl(
  sql: Sql,
  storeKey: string,
  slug: string,
  skuId: string | null,
): Promise<SelectedSkuRow | undefined> {
  const rows = await sql<SelectedSkuRow[]>`
    SELECT ${selectedSkuColumns(sql)}
    FROM products p
    JOIN skus s ON s.product_fk = p.id
    LEFT JOIN price_stats ps ON ps.sku_fk = s.id
    WHERE p.store_key = ${storeKey} AND p.link_text = ${slug}
    ORDER BY (s.sku_id = ${skuId}::text) DESC NULLS LAST, s.active DESC, s.position
    LIMIT 1
  `;
  return rows[0];
}

/** Query 1 (store + sku form). */
export async function findSkuById(sql: Sql, storeKey: string, skuId: string): Promise<SelectedSkuRow | undefined> {
  const rows = await sql<SelectedSkuRow[]>`
    SELECT ${selectedSkuColumns(sql)}
    FROM skus s
    JOIN products p ON p.id = s.product_fk
    LEFT JOIN price_stats ps ON ps.sku_fk = s.id
    WHERE s.store_key = ${storeKey} AND s.sku_id = ${skuId}
    LIMIT 1
  `;
  return rows[0];
}

/** Query 2: only for stores with variants. */
export async function findVariants(sql: Sql, productPk: string): Promise<VariantRow[]> {
  return sql<VariantRow[]>`
    SELECT sku_id, name, current_price, current_available
    FROM skus
    WHERE product_fk = ${productPk} AND active
    ORDER BY position
  `;
}

/**
 * Query 3: the price series plus the store's data gaps (more than 36 h between two
 * consecutive successful runs), limited to gaps that end after the SKU was first seen, plus the
 * store's last successful run so the caller can mark a gap that is still open.
 */
export async function findTimeline(sql: Sql, skuPk: string, storeKey: string): Promise<TimelineRow[]> {
  return sql<TimelineRow[]>`
    WITH sku_events AS (
      SELECT observed_at, price, list_price, available
      FROM price_events
      WHERE sku_fk = ${skuPk}
    ),
    successful_runs AS (
      SELECT lag(finished_at) OVER (ORDER BY finished_at) AS previous_finished_at, finished_at
      FROM collector_runs
      WHERE store_key = ${storeKey} AND status = 'success' AND finished_at IS NOT NULL
    )
    SELECT 'point' AS kind, observed_at AS t, NULL::timestamptz AS t_end, price, list_price, available
    FROM sku_events
    UNION ALL
    SELECT 'gap', previous_finished_at, finished_at, NULL, NULL, NULL
    FROM successful_runs
    WHERE finished_at - previous_finished_at > interval '36 hours'
      AND finished_at > (SELECT min(observed_at) FROM sku_events)
    UNION ALL
    SELECT 'last_success', max(finished_at), NULL, NULL, NULL, NULL
    FROM successful_runs
    ORDER BY t
  `;
}

export async function findHealth(sql: Sql): Promise<HealthRow[]> {
  return sql<HealthRow[]>`
    SELECT st.key,
      (SELECT max(r.finished_at) FROM collector_runs r
        WHERE r.store_key = st.key AND r.status = 'success') AS last_success_at,
      (SELECT count(*) FROM skus s WHERE s.store_key = st.key AND s.active)::int AS skus_active
    FROM stores st
  `;
}

/**
 * Finish time of the latest finished run (any status: partial and failed runs write prices too), for one
 * store or (null) for any store. It versions the edge cache, so no response older than the last run is served.
 */
export async function findLastFinishedRun(sql: Sql, storeKey: string | null): Promise<Date | null> {
  const rows = await sql<{ last_finished_at: Date | null }[]>`
    SELECT max(finished_at) AS last_finished_at
    FROM collector_runs
    WHERE finished_at IS NOT NULL AND (${storeKey}::text IS NULL OR store_key = ${storeKey})
  `;
  return rows[0]?.last_finished_at ?? null;
}
