import dataclasses
import datetime as dt
import gzip
import json
from urllib.parse import parse_qs, urlsplit

import httpx
import pytest
from collector.collect import CollectOptions, collect, run_status
from collector.config import Store, load_events
from collector.main import in_event_window
from collector.vtex import CrawlResult

STORE = Store(
    key="siman_ni", name="Simán Nicaragua", country="NI", currency="NIO", base_url="https://ni.siman.com",
    hosts=("ni.siman.com",), platform="vtex", variants=True, sales_channel=None, active=True,
)
TREE = [{"id": 1, "name": "Belleza", "children": [{"id": 73, "name": "Fragancias", "children": []},
                                                   {"id": 64, "name": "Rostro", "children": []}]}]


def store_handler(leaves: dict[str, list[dict]], fail_tree=False):
    def handler(request: httpx.Request) -> httpx.Response:
        url = urlsplit(str(request.url))
        if url.path.endswith("/category/tree/4"):
            return httpx.Response(503) if fail_tree else httpx.Response(200, json=TREE)
        query = parse_qs(url.query)
        products = leaves.get(query["fq"][0][2:], [])
        start, end = int(query["_from"][0]), int(query["_to"][0])
        return httpx.Response(206, json=products[start : end + 1],
                              headers={"resources": f"{start}-{end}/{len(products)}"})

    return handler


def run_collect(database_url, tmp_path, handler):
    http = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    options = CollectOptions(
        out_dir=tmp_path,
        database_url=database_url,
        client_kwargs={"delay_range": (0, 0), "retry_waits": (0, 0, 0)},
    )
    return collect(STORE, options, http=http)


def test_full_run_dedupes_products_listed_in_several_leaves(conn, database_url, tmp_path, siman_products):
    happy = siman_products[0]
    leaves = {"/1/73/": [happy, siman_products[1]], "/1/64/": [happy, siman_products[2]]}
    expected_skus = sum(len(p["items"]) for p in siman_products)

    first = run_collect(database_url, tmp_path, store_handler(leaves))
    second = run_collect(database_url, tmp_path, store_handler(leaves))

    assert first.status == "success"
    assert first.counters.products_seen == 3
    assert first.counters.skus_seen == expected_skus
    assert first.counters.events_written == expected_skus
    assert second.counters.events_written == 0
    with gzip.open(tmp_path / "raw-siman_ni.ndjson.gz", "rt", encoding="utf-8") as handle:
        lines = [json.loads(line) for line in handle]
    assert len(lines) == 3
    assert lines[0]["product"]["productId"] == "2003942"

    run = conn.execute(
        "SELECT status, categories_ok, categories_fail, products_seen, events_written, finished_at IS NOT NULL"
        " FROM collector_runs WHERE id = %s",
        (second.run_id,),
    ).fetchone()
    assert run == ("success", 2, 0, 3, 0, True)


def test_tree_failure_marks_the_run_failed(conn, database_url, tmp_path):
    outcome = run_collect(database_url, tmp_path, store_handler({}, fail_tree=True))

    assert outcome.status == "failed"
    errors = conn.execute("SELECT errors FROM collector_runs WHERE id = %s", (outcome.run_id,)).fetchone()[0]
    assert errors[0]["kind"] == "tree_failed"


@pytest.mark.parametrize(
    ("failed", "total", "aborted", "limited", "expected"),
    [
        (0, 100, False, False, "success"),
        (4, 100, False, False, "partial"),
        (5, 100, False, False, "failed"),
        (0, 100, True, False, "failed"),
        (0, 0, False, False, "failed"),
        (0, 3, False, True, "partial"),
    ],
)
def test_run_status(failed, total, aborted, limited, expected):
    crawl = CrawlResult(leaves_total=total, leaves_ok=total - failed, leaves_failed=failed, aborted=aborted)

    assert run_status(crawl, limited) == expected


@pytest.mark.parametrize(
    ("day", "expected"),
    [("2026-11-19", None), ("2026-11-20", "Black Friday 2026"), ("2026-11-29", "Black Friday 2026"),
     ("2026-11-30", "Cyber Monday 2026"), ("2026-12-01", None)],
)
def test_black_friday_window_includes_seven_lead_days(day, expected):
    event = in_event_window(load_events(), dt.date.fromisoformat(day))

    assert (event.name if event else None) == expected


def test_snapshot_reports_an_invalid_product_once_even_if_listed_twice(sinsa_products):
    from collector.collect import Snapshot

    broken = sinsa_products[0]
    broken["productName"] = ""
    snapshot = Snapshot(store_key="sinsa_ni")

    first, second = snapshot.add(broken), snapshot.add(broken)

    assert (first, second) == (True, False)
    assert [issue["kind"] for issue in snapshot.issues] == ["empty_name"]


def test_stores_due_follows_each_store_country_and_calendar():
    from collector.config import Event
    from collector.main import stores_due

    nicaragua = STORE
    salvador = dataclasses.replace(STORE, key="demo_sv", country="SV", timezone="America/El_Salvador")
    paused = dataclasses.replace(STORE, key="paused_ni", active=False)
    madrid = dataclasses.replace(STORE, key="demo_es", country="ES", timezone="Europe/Madrid")
    events = [
        Event("Solo NI", dt.date(2026, 12, 10), dt.date(2026, 12, 10), countries=("NI",)),
        Event("España", dt.date(2026, 12, 20), dt.date(2026, 12, 20), countries=("ES",)),
    ]
    stores = [nicaragua, salvador, paused, madrid]

    regular = stores_due(stores, events, dt.datetime(2026, 12, 1, 12, tzinfo=dt.UTC))
    ni_window = stores_due(stores, events, dt.datetime(2026, 12, 5, 12, tzinfo=dt.UTC), event_window_only=True)
    # 23:30 UTC on Dec 12 is already Dec 13 in Madrid, the first lead day of its Dec 20 event.
    es_lead_day = stores_due(stores, events, dt.datetime(2026, 12, 12, 23, 30, tzinfo=dt.UTC), event_window_only=True)

    assert [s.key for s in regular] == ["siman_ni", "demo_sv", "demo_es"]
    assert [s.key for s in ni_window] == ["siman_ni"]
    assert [s.key for s in es_lead_day] == ["demo_es"]
