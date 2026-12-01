import datetime as dt
from decimal import Decimal

from collector import db
from collector.normalize import ProductRow, SkuRow

UTC = dt.UTC


def product(product_id="p1", link_text=None, name="Producto"):
    return ProductRow("sinsa_ni", product_id, link_text or f"slug-{product_id}", name, None, "/A/")


def sku(sku_id="s1", product_id="p1", price="100.00", list_price=None, available=True, valid_offer=True, position=0,
        images=()):
    price_value = Decimal(price) if price is not None else None
    list_value = Decimal(list_price) if list_price else price_value
    return SkuRow("sinsa_ni", product_id, sku_id, f"SKU {sku_id}", None, position, price_value, list_value,
                  available, valid_offer, tuple(images))


class Runner:
    """Drives write_snapshot the way collect() does, with controllable run times and statuses."""

    def __init__(self, conn):
        self.conn = conn
        self.clock = dt.datetime(2026, 11, 30, 12, tzinfo=UTC)

    def run(self, products, skus, status="success"):
        self.clock += dt.timedelta(hours=6)
        run_id = self.conn.execute(
            "INSERT INTO collector_runs (store_key, started_at, status) VALUES ('sinsa_ni', %s, 'running')"
            " RETURNING id",
            (self.clock,),
        ).fetchone()[0]
        result = db.write_snapshot(
            self.conn, store_key="sinsa_ni", run_id=run_id, run_started_at=self.clock,
            products=products, skus=skus, apply_inactivity=status == "success",
        )
        db.finish_run(self.conn, run_id, status, db.RunCounters(events_written=result.events_written), [])
        self.conn.commit()
        return result


def events(conn, sku_id="s1"):
    return conn.execute(
        "SELECT e.price, e.list_price, e.available FROM price_events e JOIN skus s ON s.id = e.sku_fk"
        " WHERE s.sku_id = %s ORDER BY e.observed_at",
        (sku_id,),
    ).fetchall()


def test_sync_stores_updates_listed_stores_and_deactivates_the_rest(conn):
    from collector.config import load_stores

    conn.execute("INSERT INTO stores (key, name, country, currency, base_url) VALUES ('old_ni', 'Vieja', 'NI', 'NIO', 'https://x')")
    stores = load_stores()

    deactivated = db.sync_stores(conn, stores)

    assert deactivated == ["old_ni"]
    rows = conn.execute("SELECT key, active, timezone, locale FROM stores ORDER BY key").fetchall()
    assert rows == [
        ("old_ni", False, "UTC", "es"),
        ("siman_ni", True, "America/Managua", "es-NI"),
        ("sinsa_ni", True, "America/Managua", "es-NI"),
    ]


def test_migrate_is_idempotent(conn):
    assert db.migrate(conn) == []
    stores = conn.execute("SELECT key FROM stores ORDER BY key").fetchall()
    assert stores == [("siman_ni",), ("sinsa_ni",)]


def test_worker_ro_can_only_read(conn):
    privileges = conn.execute(
        "SELECT DISTINCT privilege_type FROM information_schema.role_table_grants WHERE grantee = 'worker_ro'"
    ).fetchall()
    assert privileges == [("SELECT",)]


def test_first_sighting_writes_one_event_and_rerun_writes_none(conn):
    runner = Runner(conn)

    first = runner.run([product()], [sku()])
    second = runner.run([product()], [sku()])

    assert first.events_written == 1
    assert second.events_written == 0
    assert events(conn) == [(Decimal("100.00"), Decimal("100.00"), True)]


def test_manual_change_of_current_price_yields_exactly_one_event(conn):
    runner = Runner(conn)
    runner.run([product()], [sku(), sku("s2", position=1)])
    conn.execute("UPDATE skus SET current_price = 1 WHERE sku_id = 's1'")
    conn.commit()

    result = runner.run([product()], [sku(), sku("s2", position=1)])

    assert result.events_written == 1
    assert len(events(conn, "s1")) == 2
    assert len(events(conn, "s2")) == 1


def test_price_list_price_and_availability_changes_are_events(conn):
    runner = Runner(conn)
    runner.run([product()], [sku()])
    runner.run([product()], [sku(price="90.00", list_price="100.00")])
    runner.run([product()], [sku(price="90.00", list_price="120.00")])
    runner.run([product()], [sku(price="90.00", list_price="120.00", available=False)])

    assert events(conn) == [
        (Decimal("100.00"), Decimal("100.00"), True),
        (Decimal("90.00"), Decimal("100.00"), True),
        (Decimal("90.00"), Decimal("120.00"), True),
        (Decimal("90.00"), Decimal("120.00"), False),
    ]


def test_last_checked_at_moves_for_every_seen_sku_even_without_change(conn):
    runner = Runner(conn)
    runner.run([product()], [sku(), sku("s2", valid_offer=False, price=None)])
    runner.run([product()], [sku(), sku("s2", valid_offer=False, price=None)])

    rows = conn.execute("SELECT sku_id, last_checked_at FROM skus ORDER BY sku_id").fetchall()
    assert [checked for _, checked in rows] == [runner.clock, runner.clock]


def test_unusable_offer_never_writes_an_event(conn):
    runner = Runner(conn)
    runner.run([product()], [sku()])
    runner.run([product()], [sku(price=None, valid_offer=False)])

    assert len(events(conn)) == 1
    current = conn.execute("SELECT current_price FROM skus WHERE sku_id = 's1'").fetchone()[0]
    assert current == Decimal("100.00")


def test_out_of_stock_without_price_records_availability_with_last_price(conn):
    runner = Runner(conn)
    runner.run([product()], [sku()])
    runner.run([product()], [sku(price=None, available=False)])

    assert events(conn)[-1] == (Decimal("100.00"), Decimal("100.00"), False)


def test_new_out_of_stock_sku_without_price_writes_nothing(conn):
    runner = Runner(conn)
    result = runner.run([product()], [sku(price=None, available=False)])

    assert result.events_written == 0
    assert conn.execute("SELECT count(*) FROM price_events WHERE price <= 0").fetchone()[0] == 0


def test_missing_from_three_success_runs_deactivates_and_return_reactivates(conn):
    runner = Runner(conn)
    both = ([product(), product("p2")], [sku(), sku("s2", "p2")])
    only_p1 = ([product()], [sku()])
    runner.run(*both)

    runner.run(*only_p1)
    runner.run(*only_p1)
    active_after_two = conn.execute("SELECT active FROM products WHERE product_id = 'p2'").fetchone()[0]
    third = runner.run(*only_p1)

    assert active_after_two is True
    assert (third.products_deactivated, third.skus_deactivated) == (1, 1)

    runner.run(*both)
    assert conn.execute("SELECT active FROM skus WHERE sku_id = 's2'").fetchone()[0] is True
    assert len(events(conn, "s2")) == 1


def test_partial_and_failed_runs_do_not_count_for_inactivity(conn):
    runner = Runner(conn)
    runner.run([product(), product("p2")], [sku(), sku("s2", "p2")])
    for status in ("partial", "failed", "partial", "success", "partial"):
        runner.run([product()], [sku()], status=status)

    assert conn.execute("SELECT active FROM products WHERE product_id = 'p2'").fetchone()[0] is True


def test_slug_taken_over_by_another_product_does_not_abort_the_run(conn):
    runner = Runner(conn)
    runner.run([product("p1", "shared-slug")], [sku("s1", "p1")])

    runner.run([product("p2", "shared-slug")], [sku("s2", "p2")])

    rows = dict(conn.execute("SELECT product_id, link_text FROM products").fetchall())
    assert rows == {"p1": "shared-slug~p1", "p2": "shared-slug"}


def test_cap_errors_keeps_a_summary():
    errors = [{"kind": "price_not_positive"}] * 500

    capped = db.cap_errors(errors)

    assert len(capped) == db.MAX_STORED_ERRORS + 1
    assert capped[-1] == {"kind": "summary", "total": 500, "by_kind": {"price_not_positive": 500}}


def test_sku_photos_follow_the_latest_run_without_writing_price_events(conn):
    runner = Runner(conn)
    runner.run([product()], [sku(images=["https://x.vteximg.com.br/a.jpg", "https://x.vteximg.com.br/b.jpg"])])
    runner.run([product()], [sku(images=["https://x.vteximg.com.br/c.jpg"])])

    urls = conn.execute("SELECT image_urls FROM skus WHERE sku_id = 's1'").fetchone()[0]
    assert urls == ["https://x.vteximg.com.br/c.jpg"]
    assert len(events(conn)) == 1
