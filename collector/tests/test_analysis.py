import datetime as dt
from decimal import Decimal

import pytest
from collector.analysis import compute_stats
from collector.config import load_analysis

UTC = dt.UTC
TODAY = dt.date(2026, 11, 30)
AS_OF = dt.datetime(2026, 11, 30, 20, tzinfo=UTC)  # 14:00 in Managua


def day_time(days_ago: int) -> dt.datetime:
    # 18:00 UTC is 12:00 in Managua: same calendar day in both zones.
    day = TODAY - dt.timedelta(days=days_ago)
    return dt.datetime(day.year, day.month, day.day, 18, tzinfo=UTC)


class Scenario:
    """One store + one SKU, with daily success runs and a hand-written price history."""

    def __init__(self, conn, key: str, timezone: str = "America/Managua"):
        self.conn = conn
        self.key = key
        conn.execute(
            "INSERT INTO stores (key, name, country, currency, base_url, timezone)"
            " VALUES (%s, %s, 'NI', 'NIO', 'x', %s)",
            (key, key, timezone),
        )
        product_fk = conn.execute(
            "INSERT INTO products (store_key, product_id, link_text, name, first_seen_at, last_seen_at)"
            " VALUES (%s, 'p', 'p', 'p', now(), now()) RETURNING id",
            (key,),
        ).fetchone()[0]
        self.sku_fk = conn.execute(
            "INSERT INTO skus (product_fk, store_key, sku_id, name, position, first_seen_at, last_seen_at,"
            " last_checked_at) VALUES (%s, %s, 's', 's', 0, now(), now(), now()) RETURNING id",
            (product_fk, key),
        ).fetchone()[0]
        self.run_id = None

    def runs(self, days_ago: range | list[int]):
        for days in days_ago:
            run_id = self.conn.execute(
                "INSERT INTO collector_runs (store_key, started_at, finished_at, status)"
                " VALUES (%s, %s, %s, 'success') RETURNING id",
                (self.key, day_time(days), day_time(days) + dt.timedelta(minutes=15)),
            ).fetchone()[0]
            self.run_id = self.run_id or run_id
        return self

    def event(self, days_ago: int, price: str, list_price: str | None = None):
        list_price = list_price or price
        self.conn.execute(
            "INSERT INTO price_events (sku_fk, observed_at, price, list_price, available, run_id)"
            " VALUES (%s, %s, %s, %s, TRUE, %s)",
            (self.sku_fk, day_time(days_ago), price, list_price, self.run_id or 0),
        )
        self.conn.execute(
            "UPDATE skus SET current_price = %s, current_list_price = %s WHERE id = %s",
            (price, list_price, self.sku_fk),
        )
        return self

    def stats(self) -> dict:
        cursor = self.conn.execute("SELECT * FROM price_stats WHERE sku_fk = %s", (self.sku_fk,))
        columns = [c.name for c in cursor.description]
        return dict(zip(columns, cursor.fetchone()))


def analyze(conn):
    return compute_stats(conn, load_analysis(), as_of=AS_OF)


def test_a_constant_price(conn):
    sku = Scenario(conn, "case_a").runs(range(130, -1, -1)).event(130, "100.00")
    analyze(conn)

    stats = sku.stats()
    assert stats["median_price_90d"] == Decimal("100.00")
    assert stats["pct_vs_median_90d"] == 0
    assert stats["pct_vs_min_all"] == 0
    assert stats["list_price_change_30d"] == 0
    assert stats["history_days"] == 130


def test_b_twenty_percent_drop_today_after_stable_months(conn):
    sku = Scenario(conn, "case_b").runs(range(120, -1, -1)).event(120, "100.00").event(0, "80.00")
    analyze(conn)

    stats = sku.stats()
    assert stats["pct_vs_median_90d"] == Decimal("-0.2000")
    assert stats["min_price_all"] == Decimal("80.00")
    assert stats["max_price_all"] == Decimal("100.00")
    assert stats["pct_vs_min_all"] == 0


def test_c_list_price_raised_thirty_percent_before_black_friday(conn):
    sku = Scenario(conn, "case_c").runs(range(150, -1, -1))
    sku.event(150, "100.00", "100.00").event(14, "100.00", "130.00")
    analyze(conn)

    stats = sku.stats()
    assert stats["list_price_change_30d"] == Decimal("0.3000")
    assert stats["pct_vs_median_90d"] == 0


def test_d_ten_days_of_history(conn):
    ten_days = Scenario(conn, "case_d").runs(range(10, -1, -1)).event(10, "50.00")
    five_days = Scenario(conn, "case_d5").runs(range(5, -1, -1)).event(5, "50.00")
    analyze(conn)

    assert ten_days.stats()["history_days"] == 10
    assert ten_days.stats()["median_price_90d"] == Decimal("50.00")
    assert ten_days.stats()["list_price_change_30d"] is None
    assert five_days.stats()["history_days"] == 5
    assert five_days.stats()["median_price_90d"] is None
    assert five_days.stats()["pct_vs_median_90d"] is None


def test_e_gap_days_do_not_enter_the_median(conn):
    # Window holds days 96..7 ago. 40 days at 100, a 5-day gap still "at 100", then 45 days at 200:
    # counting the gap would give 45/45 and a median of 150; without it the median is 200.
    covered = [d for d in range(96, -1, -1) if not 52 <= d <= 56]
    sku = Scenario(conn, "case_e").runs(covered).event(96, "100.00").event(51, "200.00")
    analyze(conn)

    assert sku.stats()["median_price_90d"] == Decimal("200.00")


def test_only_days_with_a_success_run_count(conn):
    sku = Scenario(conn, "case_partial").runs([]).event(40, "100.00")
    conn.execute(
        "INSERT INTO collector_runs (store_key, started_at, status) VALUES ('case_partial', %s, 'partial')",
        (day_time(40),),
    )
    analyze(conn)

    assert sku.stats()["median_price_90d"] is None
    assert sku.stats()["min_price_all"] == Decimal("100.00")


def test_min_price_90d_includes_the_price_still_in_effect(conn):
    sku = Scenario(conn, "case_min").runs(range(200, -1, -1))
    sku.event(200, "70.00").event(150, "120.00").event(30, "110.00")
    analyze(conn)

    stats = sku.stats()
    assert stats["min_price_all"] == Decimal("70.00")
    assert stats["min_price_90d"] == Decimal("110.00")
    assert stats["median_price_90d"] == Decimal("120.00")


def test_extreme_ratios_are_clamped_instead_of_failing(conn):
    sku = Scenario(conn, "case_clamp").runs(range(120, -1, -1)).event(120, "1.00").event(0, "20000.00")
    analyze(conn)

    assert sku.stats()["pct_vs_median_90d"] == Decimal("9999.9999")


def test_every_active_sku_gets_a_row_and_reruns_update_it(conn):
    with_history = Scenario(conn, "case_all").runs(range(3, -1, -1)).event(3, "10.00")
    without_events = Scenario(conn, "case_none")

    first = analyze(conn)
    second = analyze(conn)

    assert first == second == 2
    assert without_events.stats()["history_days"] == 0
    assert without_events.stats()["min_price_all"] is None
    assert with_history.stats()["history_days"] == 3


@pytest.mark.parametrize("hours", [5, 7])
def test_days_follow_managua_not_utc(conn, hours):
    # An event at 03:00 UTC on Nov 30 is still Nov 29 in Managua (UTC-6).
    sku = Scenario(conn, f"case_tz_{hours}")
    observed = dt.datetime(2026, 11, 30, 3 if hours == 5 else 7, tzinfo=UTC)
    conn.execute(
        "INSERT INTO price_events (sku_fk, observed_at, price, list_price, available, run_id)"
        " VALUES (%s, %s, 1, 1, TRUE, 0)",
        (sku.sku_fk, observed),
    )
    analyze(conn)

    assert sku.stats()["history_days"] == (1 if hours == 5 else 0)


def test_each_store_counts_days_in_its_own_timezone(conn):
    # 03:00 UTC on Nov 30 is Nov 29 in Managua (UTC-6) but already Nov 30 in Madrid (UTC+1).
    observed = dt.datetime(2026, 11, 30, 3, tzinfo=UTC)
    managua = Scenario(conn, "case_tz_managua")
    madrid = Scenario(conn, "case_tz_madrid", timezone="Europe/Madrid")
    for sku in (managua, madrid):
        conn.execute(
            "INSERT INTO price_events (sku_fk, observed_at, price, list_price, available, run_id)"
            " VALUES (%s, %s, 1, 1, TRUE, 0)",
            (sku.sku_fk, observed),
        )
    analyze(conn)

    assert managua.stats()["history_days"] == 1
    assert madrid.stats()["history_days"] == 0
