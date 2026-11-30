"""price_stats: facts only, never verdicts (doc 01 §6, decision "option B")."""

from __future__ import annotations

import datetime as dt
import logging
import time

import psycopg

from .config import AnalysisConfig

log = logging.getLogger(__name__)

MIN_PRICE_WINDOW_DAYS = 90

# Day windows are half-open on the left: "(today - N, today]" holds exactly N calendar days.
#   median of price:        (today - window - exclude, today - exclude]
#   recent list price:      (today - recent, today]
#   reference list price:   (today - recent - reference, today - recent]
# A day only counts when its store had a 'success' run that day (00 §8: gaps are not data).
STATS_SQL_TEMPLATE = """
WITH params AS (
  SELECT %(as_of)s::timestamptz AS as_of,
         (%(as_of)s::timestamptz AT TIME ZONE %(tz)s)::date AS today
),
covered_days AS (
  SELECT DISTINCT r.store_key, (r.started_at AT TIME ZONE %(tz)s)::date AS day
    FROM collector_runs r, params
   WHERE r.status = 'success'
     AND r.started_at <= params.as_of
     AND (r.started_at AT TIME ZONE %(tz)s)::date > params.today - %(longest_window)s
),
active_skus AS (
  SELECT id, store_key, current_price FROM skus WHERE active
),
events AS (
  SELECT e.sku_fk, a.store_key, e.observed_at, e.price, e.list_price,
         (e.observed_at AT TIME ZONE %(tz)s)::date AS valid_from_day,
         COALESCE(((lead(e.observed_at) OVER per_sku) AT TIME ZONE %(tz)s)::date, params.today + 1) AS valid_to_day
    FROM price_events e
    JOIN active_skus a ON a.id = e.sku_fk
   CROSS JOIN params
   WHERE e.observed_at <= params.as_of
  WINDOW per_sku AS (PARTITION BY e.sku_fk ORDER BY e.observed_at)
),
-- Step function sampled at the end of each covered day: the event valid when the day closed.
daily AS (
  SELECT ev.sku_fk, d.day, ev.price, ev.list_price
    FROM events ev
    JOIN covered_days d
      ON d.store_key = ev.store_key
     AND d.day >= ev.valid_from_day
     AND d.day < ev.valid_to_day
),
daily_stats AS (
  SELECT daily.sku_fk,
         percentile_cont(0.5) WITHIN GROUP (ORDER BY daily.price) FILTER (
           WHERE daily.day >  params.today - %(median_window)s - %(median_exclude)s
             AND daily.day <= params.today - %(median_exclude)s
         ) AS median_price,
         max(daily.list_price) FILTER (
           WHERE daily.day > params.today - %(recent_days)s
         ) AS recent_max_list_price,
         percentile_cont(0.5) WITHIN GROUP (ORDER BY daily.list_price) FILTER (
           WHERE daily.day >  params.today - %(recent_days)s - %(reference_days)s
             AND daily.day <= params.today - %(recent_days)s
         ) AS reference_median_list_price
    FROM daily
   CROSS JOIN params
   GROUP BY daily.sku_fk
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
         round(ds.median_price::numeric, 2) AS median_price_90d,
         es.min_price_all,
         es.max_price_all,
         es.min_price_90d,
         ds.recent_max_list_price,
         ds.reference_median_list_price::numeric AS reference_median_list_price
    FROM active_skus a
   CROSS JOIN params
    LEFT JOIN event_stats es ON es.sku_fk = a.id
    LEFT JOIN daily_stats ds ON ds.sku_fk = a.id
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



def clamped_ratio(current: str, reference: str) -> str:
    """(current - reference) / reference as NUMERIC(6,4).

    Clamped to ±99.9999 so one absurd price cannot overflow the column and abort the whole
    statement. The CASE matters: greatest()/least() skip NULLs, so they alone would turn a
    missing reference into -99.9999.
    """
    ratio = f"round(({current} - {reference}) / {reference}, 4)"
    return f"CASE WHEN {ratio} IS NULL THEN NULL ELSE least(greatest({ratio}, -99.9999), 99.9999) END"


STATS_SQL = STATS_SQL_TEMPLATE.format(
    pct_vs_median=clamped_ratio("f.current_price", "f.median_price_90d"),
    pct_vs_min=clamped_ratio("f.current_price", "f.min_price_all"),
    list_change=clamped_ratio("f.recent_max_list_price", "f.reference_median_list_price"),
)


def compute_stats(
    conn: psycopg.Connection, config: AnalysisConfig, as_of: dt.datetime | None = None
) -> int:
    as_of = as_of or dt.datetime.now(dt.UTC)
    longest_window = max(
        config.median_window_days + config.median_exclude_last_days,
        config.list_price_recent_days + config.list_price_reference_days,
    )
    params = {
        "as_of": as_of,
        "tz": config.day_timezone,
        "median_window": config.median_window_days,
        "median_exclude": config.median_exclude_last_days,
        "recent_days": config.list_price_recent_days,
        "reference_days": config.list_price_reference_days,
        "longest_window": longest_window,
        "min_window": MIN_PRICE_WINDOW_DAYS,
    }
    started = time.monotonic()
    with conn.transaction():
        cursor = conn.execute(STATS_SQL, params)
        written = cursor.rowcount
    log.info("price_stats: %d SKUs in %.1fs", written, time.monotonic() - started)
    return written
