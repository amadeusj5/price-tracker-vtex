"""Exports a small, real sample of the database as db/fixtures/dev_seed.sql (doc 01 §9)."""

from __future__ import annotations

import datetime as dt
from pathlib import Path

import psycopg
from psycopg import sql
from psycopg.types.json import Jsonb

# Products the other agents' acceptance criteria refer to (doc 02 §7).
ANCHOR_PRODUCTS = {"sinsa_ni": ["100397771"], "siman_ni": ["2003942"]}

TABLES = [
    ("collector_runs", "id"),
    ("products", "id"),
    ("skus", "id"),
    ("price_events", None),
    ("price_stats", None),
]


def _pick_products(conn: psycopg.Connection, store_key: str, sku_budget: int) -> list[int]:
    """Anchors first, then multi-variant products, then a stable pseudo-random mix of the rest."""
    rows = conn.execute(
        """
        SELECT p.id, count(s.id) AS skus,
               p.product_id = ANY(%s) AS anchor
          FROM products p
          JOIN skus s ON s.product_fk = p.id
         WHERE p.store_key = %s AND s.current_price IS NOT NULL
         GROUP BY p.id
         ORDER BY anchor DESC, count(s.id) BETWEEN 2 AND 6 DESC, md5(p.product_id)
        """,
        (ANCHOR_PRODUCTS.get(store_key, []), store_key),
    ).fetchall()
    picked, used = [], 0
    for product_fk, sku_count, anchor in rows:
        if not anchor and used + sku_count > sku_budget:
            continue
        picked.append(product_fk)
        used += sku_count
        if used >= sku_budget:
            break
    return picked


def _insert_statements(conn: psycopg.Connection, table: str, where: sql.Composable, params) -> list[str]:
    cursor = conn.execute(sql.SQL("SELECT * FROM {} WHERE ").format(sql.Identifier(table)) + where, params)
    columns = [c.name for c in cursor.description]
    statements = []
    for row in cursor.fetchall():
        values = sql.SQL(", ").join(sql.Literal(Jsonb(v) if isinstance(v, (dict, list)) else v) for v in row)
        statement = sql.SQL("INSERT INTO {} ({}) VALUES ({}) ON CONFLICT DO NOTHING;").format(
            sql.Identifier(table), sql.SQL(", ").join(sql.Identifier(c) for c in columns), values
        )
        statements.append(statement.as_string(conn))
    return statements


def export_dev_seed(conn: psycopg.Connection, out: Path, per_store: int = 25) -> int:
    product_ids: list[int] = []
    for store_key in ANCHOR_PRODUCTS:
        product_ids += _pick_products(conn, store_key, per_store)
    sku_ids = [r[0] for r in conn.execute("SELECT id FROM skus WHERE product_fk = ANY(%s)", (product_ids,))]
    run_ids = [
        r[0]
        for r in conn.execute(
            "SELECT DISTINCT r.id FROM collector_runs r WHERE r.store_key IN"
            " (SELECT store_key FROM products WHERE id = ANY(%s))",
            (product_ids,),
        )
    ]

    filters = {
        "collector_runs": (sql.SQL("id = ANY(%s) ORDER BY id"), (run_ids,)),
        "products": (sql.SQL("id = ANY(%s) ORDER BY id"), (product_ids,)),
        "skus": (sql.SQL("id = ANY(%s) ORDER BY id"), (sku_ids,)),
        "price_events": (sql.SQL("sku_fk = ANY(%s) ORDER BY sku_fk, observed_at"), (sku_ids,)),
        "price_stats": (sql.SQL("sku_fk = ANY(%s) ORDER BY sku_fk"), (sku_ids,)),
    }
    lines = [
        "-- Development seed: a real sample collected from the public VTEX APIs of SINSA and Simán",
        f"-- (exported {dt.date.today().isoformat()} by `python -m collector dev-seed`). Load after the migrations:",
        "--   psql \"$DATABASE_URL\" -f db/fixtures/dev_seed.sql",
        "-- The sample comes from local test runs over a few categories, so every run is 'partial'.",
        "BEGIN;",
    ]
    for table, id_column in TABLES:
        where, params = filters[table]
        lines.append(f"\n-- {table}")
        lines += _insert_statements(conn, table, where, params)
        if id_column:
            lines.append(
                f"DO $$ BEGIN PERFORM setval(pg_get_serial_sequence('{table}', '{id_column}'),"
                f" GREATEST((SELECT max({id_column}) FROM {table}), 1)); END $$;"
            )
    lines.append("COMMIT;\n")
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text("\n".join(lines), encoding="utf-8")
    return len(sku_ids)
