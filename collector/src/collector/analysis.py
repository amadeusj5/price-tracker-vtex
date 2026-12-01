"""price_stats: facts only, never verdicts (docs/base-de-datos.md#estadísticas-price_stats)."""

from __future__ import annotations

import datetime as dt
import logging
import time

import psycopg

from .config import AnalysisConfig

log = logging.getLogger(__name__)

MIN_PRICE_WINDOW_DAYS = 90

# The daily series (price in effect at the end of each covered day) is never materialised:
# 100k SKUs x 120 days is 12M rows and a 500 MB sort. Instead each event gets a weight per
# window = how many covered days it was the closing price of, and medians are weighted.
# This yields exactly percentile_cont(0.5) over the daily series.
#
# Windows as [start, end) day ranges, today included where it applies:
#   median of price:      [today - window - exclude + 1, today - exclude + 1)
#   recent list price:    [today - recent + 1, today + 1)
#   reference list price: [today - recent - reference + 1, today - recent + 1)
# A day is covered only when its store had a 'success' run that day (gaps are not data).
STATS_SQL_TEMPLATE = """
WITH params AS (
  SELECT %(as_of)s::timestamptz AS as_of,
         (%(as_of)s::timestamptz AT TIME ZONE %(tz)s)::date AS today
),
windows AS (
  SELECT today,
         today - %(longest_window)s + 1                  AS calendar_start,
         today - %(median_window)s - %(median_exclude)s + 1 AS median_start,
         today - %(median_exclude)s + 1                  AS median_end,
         today - %(recent_days)s + 1                     AS recent_start,
         today + 1                                       AS recent_end,
         today - %(recent_days)s - %(reference_days)s + 1 AS reference_start,
         today - %(recent_days)s + 1                     AS reference_end
    FROM params
),
covered_days AS (
  SELECT DISTINCT r.store_key, (r.started_at AT TIME ZONE %(tz)s)::date AS day
    FROM collector_runs r
   CROSS JOIN params
   WHERE r.status = 'success'
     AND r.started_at <= params.as_of
     AND r.store_key = ANY(%(store_keys)s)
),
-- covered_before[i] = covered days strictly before calendar_start + i - 1, per store.
-- Covered days in [lo, hi) = covered_before[hi] - covered_before[lo].
store_calendar AS (
  SELECT st.key AS store_key,
         array_agg(
           (SELECT count(*) FROM covered_days c
             WHERE c.store_key = st.key AND c.day >= w.calendar_start AND c.day < cal.day)
           ORDER BY cal.day
         ) AS covered_before
    FROM stores st
   CROSS JOIN windows w
   CROSS JOIN LATERAL generate_series(w.calendar_start, w.recent_end, interval '1 day') AS cal(day)
   WHERE st.key = ANY(%(store_keys)s)
   GROUP BY st.key
),
active_skus AS (
  SELECT id, store_key, current_price FROM skus WHERE active AND store_key = ANY(%(store_keys)s)
),
events AS (
  SELECT e.sku_fk, a.store_key, e.observed_at, e.price, e.list_price,
         (e.observed_at AT TIME ZONE %(tz)s)::date AS valid_from_day,
         COALESCE(((lead(e.observed_at) OVER per_sku) AT TIME ZONE %(tz)s)::date, params.today + 1)
           AS valid_to_day
    FROM price_events e
    JOIN active_skus a ON a.id = e.sku_fk
   CROSS JOIN params
   WHERE e.observed_at <= params.as_of
  WINDOW per_sku AS (PARTITION BY e.sku_fk ORDER BY e.observed_at)
),
weighted AS (
  SELECT ev.sku_fk, ev.price, ev.list_price,
         {median_weight} AS median_days,
         {recent_weight} AS recent_days,
         {reference_weight} AS reference_days
    FROM events ev
    JOIN store_calendar sc ON sc.store_key = ev.store_key
   CROSS JOIN windows w
   WHERE ev.valid_to_day > w.calendar_start
),
price_ranked AS (
  SELECT sku_fk, price AS value,
         sum(median_days) OVER (PARTITION BY sku_fk ORDER BY price ROWS UNBOUNDED PRECEDING) AS running,
         sum(median_days) OVER (PARTITION BY sku_fk) AS total
    FROM weighted
   WHERE median_days > 0
),
list_ranked AS (
  SELECT sku_fk, list_price AS value,
         sum(reference_days) OVER (PARTITION BY sku_fk ORDER BY list_price ROWS UNBOUNDED PRECEDING) AS running,
         sum(reference_days) OVER (PARTITION BY sku_fk) AS total
    FROM weighted
   WHERE reference_days > 0
),
price_median AS ({median_of_price_ranked}),
list_median AS ({median_of_list_ranked}),
recent_list AS (
  SELECT sku_fk, max(list_price) AS recent_max_list_price
    FROM weighted
   WHERE recent_days > 0
   GROUP BY sku_fk
),
event_stats AS (
  SELECT ev.sku_fk,
         min(ev.observed_at) AS first_observed_at,
         min(ev.price) AS min_price_all,
         max(ev.price) AS max_price_all,
         min(ev.price) FILTER (WHERE ev.valid_to_day > params.today - %(min_window)s) AS min_price_90d
    FROM events ev
   CROSS JOIN params
   GROUP BY ev.sku_fk
),
facts AS (
  SELECT a.id AS sku_fk,
         a.current_price,
         COALESCE(params.today - (es.first_observed_at AT TIME ZONE %(tz)s)::date, 0) AS history_days,
         round(pm.median, 2) AS median_price_90d,
         es.min_price_all,
         es.max_price_all,
         es.min_price_90d,
         rl.recent_max_list_price,
         lm.median AS reference_median_list_price
    FROM active_skus a
   CROSS JOIN params
    LEFT JOIN event_stats es ON es.sku_fk = a.id
    LEFT JOIN price_median pm ON pm.sku_fk = a.id
    LEFT JOIN list_median lm ON lm.sku_fk = a.id
    LEFT JOIN recent_list rl ON rl.sku_fk = a.id
)
INSERT INTO price_stats (sku_fk, computed_at, history_days, median_price_90d, pct_vs_median_90d,
                         min_price_all, max_price_all, min_price_90d, pct_vs_min_all, list_price_change_30d)
SELECT f.sku_fk,
       now(),
       f.history_days,
       f.median_price_90d,
       {pct_vs_median},
       f.min_price_all,
       f.max_price_all,
       f.min_price_90d,
       {pct_vs_min},
       {list_change}
  FROM facts f
ON CONFLICT (sku_fk) DO UPDATE
   SET computed_at = EXCLUDED.computed_at,
       history_days = EXCLUDED.history_days,
       median_price_90d = EXCLUDED.median_price_90d,
       pct_vs_median_90d = EXCLUDED.pct_vs_median_90d,
       min_price_all = EXCLUDED.min_price_all,
       max_price_all = EXCLUDED.max_price_all,
       min_price_90d = EXCLUDED.min_price_90d,
       pct_vs_min_all = EXCLUDED.pct_vs_min_all,
       list_price_change_30d = EXCLUDED.list_price_change_30d
"""


def covered_days_weight(window_start: str, window_end: str) -> str:
    """Covered days in [valid_from, valid_to) ∩ [window_start, window_end), via the store calendar."""
    low = f"greatest(ev.valid_from_day, {window_start})"
    high = f"least(ev.valid_to_day, {window_end})"
    return (
        f"CASE WHEN {high} > {low}"
        f" THEN sc.covered_before[{high} - w.calendar_start + 1] - sc.covered_before[{low} - w.calendar_start + 1]"
        f" ELSE 0 END"
    )


def weighted_median(ranked_cte: str) -> str:
    """percentile_cont(0.5) of rows (value, weight): the mean of the two middle positions."""
    return (
        f"SELECT sku_fk,"
        f" (min(value) FILTER (WHERE running >= floor((total + 1) / 2.0))"
        f"  + min(value) FILTER (WHERE running >= floor(total / 2.0) + 1)) / 2 AS median"
        f" FROM {ranked_cte} GROUP BY sku_fk"
    )


def clamped_ratio(current: str, reference: str) -> str:
    """(current - reference) / reference as NUMERIC(8,4).

    Clamped to ±9999.9999 so one absurd price cannot overflow the column and abort the whole
    statement. The CASE matters: greatest()/least() skip NULLs, so they alone would turn a
    missing reference into -9999.9999.
    """
    ratio = f"round(({current} - {reference}) / {reference}, 4)"
    return f"CASE WHEN {ratio} IS NULL THEN NULL ELSE least(greatest({ratio}, -9999.9999), 9999.9999) END"


STATS_SQL = STATS_SQL_TEMPLATE.format(
    median_weight=covered_days_weight("w.median_start", "w.median_end"),
    recent_weight=covered_days_weight("w.recent_start", "w.recent_end"),
    reference_weight=covered_days_weight("w.reference_start", "w.reference_end"),
    median_of_price_ranked=weighted_median("price_ranked"),
    median_of_list_ranked=weighted_median("list_ranked"),
    pct_vs_median=clamped_ratio("f.current_price", "f.median_price_90d"),
    pct_vs_min=clamped_ratio("f.current_price", "f.min_price_all"),
    list_change=clamped_ratio("f.recent_max_list_price", "f.reference_median_list_price"),
)


def stores_by_timezone(conn: psycopg.Connection) -> list[tuple[str, list[str]]]:
    rows = conn.execute(
        "SELECT timezone, array_agg(key ORDER BY key) FROM stores WHERE active GROUP BY timezone ORDER BY timezone"
    ).fetchall()
    return [(timezone, list(keys)) for timezone, keys in rows]


def compute_stats(conn: psycopg.Connection, config: AnalysisConfig, as_of: dt.datetime | None = None) -> int:
    """Recomputes price_stats for every active SKU. Calendar days are each store's own, so the statement
    runs once per timezone."""
    as_of = as_of or dt.datetime.now(dt.UTC)
    longest_window = max(
        config.median_window_days + config.median_exclude_last_days,
        config.list_price_recent_days + config.list_price_reference_days,
        MIN_PRICE_WINDOW_DAYS,
    )
    base_params = {
        "as_of": as_of,
        "median_window": config.median_window_days,
        "median_exclude": config.median_exclude_last_days,
        "recent_days": config.list_price_recent_days,
        "reference_days": config.list_price_reference_days,
        "longest_window": longest_window,
        "min_window": MIN_PRICE_WINDOW_DAYS,
    }
    started = time.monotonic()
    written = 0
    with conn.transaction():
        for timezone, store_keys in stores_by_timezone(conn):
            params = {**base_params, "tz": timezone, "store_keys": store_keys}
            written += conn.execute(STATS_SQL, params).rowcount
    log.info("price_stats: %d SKUs in %.1fs", written, time.monotonic() - started)
    return written
