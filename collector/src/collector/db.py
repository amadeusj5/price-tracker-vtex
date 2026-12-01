"""Database writes: migrations, runs and the change detector."""

from __future__ import annotations

import datetime as dt
import hashlib
import json
import logging
import os
from collections.abc import Iterable
from dataclasses import dataclass
from pathlib import Path

import psycopg

from .config import MIGRATIONS_DIR, Store
from .normalize import ProductRow, SkuRow

log = logging.getLogger(__name__)

MAX_STORED_ERRORS = 200


def database_url() -> str:
    url = os.environ.get("DATABASE_URL")
    if not url:
        raise SystemExit("DATABASE_URL is not set")
    return url


def connect(url: str | None = None) -> psycopg.Connection:
    # prepare_threshold=None: Neon's pooler runs PgBouncer in transaction mode.
    return psycopg.connect(url or database_url(), prepare_threshold=None)


# ---------------------------------------------------------------- migrations


def migrate(conn: psycopg.Connection, migrations_dir: Path = MIGRATIONS_DIR) -> list[str]:
    with conn.transaction():
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS schema_migrations (
              filename    TEXT PRIMARY KEY,
              checksum    TEXT NOT NULL,
              applied_at  TIMESTAMPTZ NOT NULL DEFAULT now()
            )
            """
        )
    applied = dict(conn.execute("SELECT filename, checksum FROM schema_migrations").fetchall())
    conn.commit()
    newly_applied = []
    for path in sorted(migrations_dir.glob("*.sql")):
        sql = path.read_text(encoding="utf-8")
        checksum = hashlib.sha256(sql.encode()).hexdigest()
        if path.name in applied:
            if applied[path.name] != checksum:
                log.warning("migration %s changed after being applied; not re-running it", path.name)
            continue
        with conn.transaction():
            conn.execute(sql)
            conn.execute(
                "INSERT INTO schema_migrations (filename, checksum) VALUES (%s, %s)", (path.name, checksum)
            )
        log.info("applied %s", path.name)
        newly_applied.append(path.name)
    return newly_applied


# ---------------------------------------------------------------- runs


def ensure_store(conn: psycopg.Connection, store: Store) -> None:
    conn.execute(
        """
        INSERT INTO stores (key, name, country, currency, base_url, active, timezone, locale)
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
        ON CONFLICT (key) DO UPDATE
          SET name = EXCLUDED.name, country = EXCLUDED.country, currency = EXCLUDED.currency,
              base_url = EXCLUDED.base_url, active = EXCLUDED.active,
              timezone = EXCLUDED.timezone, locale = EXCLUDED.locale
        """,
        (
            store.key,
            store.name,
            store.country,
            store.currency,
            store.base_url,
            store.active,
            store.timezone,
            store.locale,
        ),
    )


def sync_stores(conn: psycopg.Connection, stores: list[Store]) -> list[str]:
    """Makes the stores table match config/stores.yaml. A store no longer listed is deactivated, never deleted.

    Returns the keys that were deactivated.
    """
    with conn.transaction():
        for store in stores:
            ensure_store(conn, store)
        listed = [store.key for store in stores]
        rows = conn.execute(
            "UPDATE stores SET active = FALSE WHERE active AND NOT (key = ANY(%s)) RETURNING key",
            (listed,),
        ).fetchall()
    return [row[0] for row in rows]


def start_run(conn: psycopg.Connection, store_key: str) -> tuple[int, dt.datetime]:
    row = conn.execute(
        """
        INSERT INTO collector_runs (store_key, started_at, status)
        VALUES (%s, now(), 'running')
        RETURNING id, started_at
        """,
        (store_key,),
    ).fetchone()
    return row[0], row[1]


def cap_errors(errors: list[dict]) -> list[dict]:
    """Keep collector_runs.errors small: the first entries plus a count per kind."""
    if not errors:
        return []
    counts: dict[str, int] = {}
    for error in errors:
        counts[error.get("kind", "unknown")] = counts.get(error.get("kind", "unknown"), 0) + 1
    kept = errors[:MAX_STORED_ERRORS]
    kept.append({"kind": "summary", "total": len(errors), "by_kind": counts})
    return kept


@dataclass
class RunCounters:
    categories_ok: int = 0
    categories_fail: int = 0
    products_seen: int = 0
    skus_seen: int = 0
    events_written: int = 0


def finish_run(
    conn: psycopg.Connection, run_id: int, status: str, counters: RunCounters, errors: list[dict]
) -> None:
    conn.execute(
        """
        UPDATE collector_runs
           SET finished_at = now(), status = %s,
               categories_ok = %s, categories_fail = %s,
               products_seen = %s, skus_seen = %s, events_written = %s,
               errors = %s::jsonb
         WHERE id = %s
        """,
        (
            status,
            counters.categories_ok,
            counters.categories_fail,
            counters.products_seen,
            counters.skus_seen,
            counters.events_written,
            json.dumps(cap_errors(errors), ensure_ascii=False, default=str),
            run_id,
        ),
    )


# ---------------------------------------------------------------- change detector

TEMP_TABLES_SQL = """
CREATE TEMP TABLE tmp_products (
  store_key      TEXT NOT NULL,
  product_id     TEXT NOT NULL,
  link_text      TEXT NOT NULL,
  name           TEXT NOT NULL,
  brand          TEXT,
  category_path  TEXT
) ON COMMIT DROP;
CREATE TEMP TABLE tmp_skus (
  store_key    TEXT NOT NULL,
  product_id   TEXT NOT NULL,
  sku_id       TEXT NOT NULL,
  name         TEXT NOT NULL,
  ean          TEXT,
  position     SMALLINT NOT NULL,
  price        NUMERIC(12,2),
  list_price   NUMERIC(12,2),
  available    BOOLEAN NOT NULL,
  valid_offer  BOOLEAN NOT NULL,
  image_urls   TEXT[] NOT NULL
) ON COMMIT DROP;
"""

# A stale product still holding a slug that a different product now uses would break
# products_store_link_idx and abort the whole run, so the stale row gives the slug up.
RELEASE_REUSED_SLUGS_SQL = """
UPDATE products p
   SET link_text = p.link_text || '~' || p.product_id
  FROM tmp_products t
 WHERE p.store_key = t.store_key
   AND p.link_text = t.link_text
   AND p.product_id <> t.product_id
"""

UPSERT_PRODUCTS_SQL = """
INSERT INTO products (store_key, product_id, link_text, name, brand, category_path,
                      first_seen_at, last_seen_at, active)
SELECT store_key, product_id, link_text, name, brand, category_path, %(ts)s, %(ts)s, TRUE
  FROM tmp_products
ON CONFLICT (store_key, product_id) DO UPDATE
   SET link_text = EXCLUDED.link_text,
       name = EXCLUDED.name,
       brand = EXCLUDED.brand,
       category_path = EXCLUDED.category_path,
       last_seen_at = EXCLUDED.last_seen_at,
       active = TRUE
"""

UPSERT_SKUS_SQL = """
INSERT INTO skus (product_fk, store_key, sku_id, name, ean, position,
                  first_seen_at, last_seen_at, last_checked_at, active, image_urls)
SELECT p.id, t.store_key, t.sku_id, t.name, t.ean, t.position, %(ts)s, %(ts)s, %(ts)s, TRUE, t.image_urls
  FROM tmp_skus t
  JOIN products p ON p.store_key = t.store_key AND p.product_id = t.product_id
ON CONFLICT (store_key, sku_id) DO UPDATE
   SET product_fk = EXCLUDED.product_fk,
       name = EXCLUDED.name,
       ean = EXCLUDED.ean,
       position = EXCLUDED.position,
       last_seen_at = EXCLUDED.last_seen_at,
       last_checked_at = EXCLUDED.last_checked_at,
       active = TRUE,
       image_urls = EXCLUDED.image_urls
"""

# t.price is NULL only for out-of-stock SKUs that VTEX sent without a price: the last known
# price is carried so the availability change is still recorded (never a price of 0).
INSERT_EVENTS_SQL = """
INSERT INTO price_events (sku_fk, observed_at, price, list_price, available, run_id)
SELECT s.id, %(ts)s,
       COALESCE(t.price, s.current_price),
       COALESCE(t.list_price, s.current_list_price),
       t.available,
       %(run_id)s
  FROM tmp_skus t
  JOIN skus s ON s.store_key = t.store_key AND s.sku_id = t.sku_id
 WHERE t.valid_offer
   AND COALESCE(t.price, s.current_price) IS NOT NULL
   AND (s.current_price IS NULL
        OR s.current_price      IS DISTINCT FROM COALESCE(t.price, s.current_price)
        OR s.current_list_price IS DISTINCT FROM COALESCE(t.list_price, s.current_list_price)
        OR s.current_available  IS DISTINCT FROM t.available)
ON CONFLICT (sku_fk, observed_at) DO NOTHING
"""

UPDATE_CURRENT_SQL = """
UPDATE skus s
   SET current_price      = COALESCE(t.price, s.current_price),
       current_list_price = COALESCE(t.list_price, s.current_list_price),
       current_available  = t.available
  FROM tmp_skus t
 WHERE s.store_key = t.store_key
   AND s.sku_id = t.sku_id
   AND t.valid_offer
"""

# Oldest start among the last 3 success runs, the current one included.
INACTIVITY_THRESHOLD_SQL = """
SELECT started_at FROM (
  SELECT started_at FROM collector_runs
   WHERE store_key = %(store_key)s AND status = 'success' AND id <> %(run_id)s
  UNION ALL
  SELECT %(ts)s::timestamptz
) recent
ORDER BY started_at DESC
OFFSET 2 LIMIT 1
"""


@dataclass
class WriteResult:
    events_written: int
    products_deactivated: int = 0
    skus_deactivated: int = 0


def write_snapshot(
    conn: psycopg.Connection,
    *,
    store_key: str,
    run_id: int,
    run_started_at: dt.datetime,
    products: Iterable[ProductRow],
    skus: Iterable[SkuRow],
    apply_inactivity: bool,
) -> WriteResult:
    params = {"ts": run_started_at, "run_id": run_id, "store_key": store_key}
    with conn.transaction():
        conn.execute(TEMP_TABLES_SQL)
        with conn.cursor() as cur:
            with cur.copy(
                "COPY tmp_products (store_key, product_id, link_text, name, brand, category_path) FROM STDIN"
            ) as copy:
                for p in products:
                    copy.write_row((p.store_key, p.product_id, p.link_text, p.name, p.brand, p.category_path))
            with cur.copy(
                "COPY tmp_skus (store_key, product_id, sku_id, name, ean, position, price, list_price,"
                " available, valid_offer, image_urls) FROM STDIN"
            ) as copy:
                for s in skus:
                    copy.write_row(
                        (
                            s.store_key,
                            s.product_id,
                            s.sku_id,
                            s.name,
                            s.ean,
                            s.position,
                            s.price,
                            s.list_price,
                            s.available,
                            s.valid_offer,
                            list(s.image_urls),
                        )
                    )
            cur.execute("ANALYZE tmp_products")
            cur.execute("ANALYZE tmp_skus")
            cur.execute(RELEASE_REUSED_SLUGS_SQL)
            cur.execute(UPSERT_PRODUCTS_SQL, params)
            cur.execute(UPSERT_SKUS_SQL, params)
            cur.execute(INSERT_EVENTS_SQL, params)
            result = WriteResult(events_written=cur.rowcount)
            cur.execute(UPDATE_CURRENT_SQL, params)

            if apply_inactivity:
                threshold_row = cur.execute(INACTIVITY_THRESHOLD_SQL, params).fetchone()
                if threshold_row is not None:
                    threshold = threshold_row[0]
                    cur.execute(
                        "UPDATE products SET active = FALSE"
                        " WHERE store_key = %s AND active AND last_seen_at < %s",
                        (store_key, threshold),
                    )
                    result.products_deactivated = cur.rowcount
                    cur.execute(
                        "UPDATE skus SET active = FALSE WHERE store_key = %s AND active AND last_seen_at < %s",
                        (store_key, threshold),
                    )
                    result.skus_deactivated = cur.rowcount
    return result
