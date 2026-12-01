"""CLI: python -m collector collect --store <key> | analyze | migrate | sync-stores | window-check | dev-seed."""

from __future__ import annotations

import argparse
import datetime as dt
import logging
import os
import sys
from pathlib import Path
from zoneinfo import ZoneInfo

from . import db
from .analysis import compute_stats
from .collect import CollectOptions, collect
from .config import Event, get_store, load_analysis, load_events, load_stores

log = logging.getLogger("collector")

EVENT_LEAD_DAYS = 7


def in_event_window(events: list[Event], today: dt.date, lead_days: int = EVENT_LEAD_DAYS) -> Event | None:
    for event in events:
        if event.start - dt.timedelta(days=lead_days) <= today <= event.end:
            return event
    return None


def cmd_collect(args: argparse.Namespace) -> int:
    store = get_store(args.store)
    if not store.active:
        log.info("%s is not active in stores.yaml; nothing to do", store.key)
        return 0
    options = CollectOptions(
        out_dir=Path(args.out_dir),
        leaf_paths=args.leaf or None,
        max_leaves=args.max_leaves,
        split_threshold=args.split_threshold,
    )
    outcome = collect(store, options)
    print(
        f"run_id={outcome.run_id} status={outcome.status} leaves_ok={outcome.counters.categories_ok}"
        f" leaves_fail={outcome.counters.categories_fail} products={outcome.counters.products_seen}"
        f" skus={outcome.counters.skus_seen} events={outcome.counters.events_written}"
        f" deactivated_products={outcome.products_deactivated} deactivated_skus={outcome.skus_deactivated}"
        f" requests={outcome.requests_made} seconds={outcome.seconds}"
    )
    # A failed run exits non-zero so GitHub's own failure e-mail is the only alert.
    return 1 if outcome.status == "failed" else 0


def cmd_analyze(args: argparse.Namespace) -> int:
    with db.connect() as conn:
        written = compute_stats(conn, load_analysis())
    print(f"price_stats rows={written}")
    return 0


def cmd_migrate(args: argparse.Namespace) -> int:
    with db.connect() as conn:
        applied = db.migrate(conn)
        deactivated = db.sync_stores(conn, load_stores())
    print("applied: " + (", ".join(applied) if applied else "nothing (up to date)"))
    if deactivated:
        print("deactivated stores no longer in stores.yaml: " + ", ".join(deactivated))
    return 0


def cmd_sync_stores(args: argparse.Namespace) -> int:
    with db.connect() as conn:
        deactivated = db.sync_stores(conn, load_stores())
    print("stores synced" + (f"; deactivated: {', '.join(deactivated)}" if deactivated else ""))
    return 0


def cmd_window_check(args: argparse.Namespace) -> int:
    today = dt.datetime.now(ZoneInfo(load_analysis().day_timezone)).date()
    if args.date:
        today = dt.date.fromisoformat(args.date)
    event = in_event_window(load_events(), today)
    should_run = event is not None
    line = f"run={'true' if should_run else 'false'}"
    print(line + (f" event={event.name}" if event else ""))
    github_output = os.environ.get("GITHUB_OUTPUT")
    if github_output:
        with open(github_output, "a", encoding="utf-8") as handle:
            handle.write(line + "\n")
    return 0


def cmd_dev_seed(args: argparse.Namespace) -> int:
    from .devseed import export_dev_seed

    with db.connect() as conn:
        count = export_dev_seed(conn, Path(args.out), per_store=args.per_store)
    print(f"wrote {args.out} with {count} SKUs")
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="collector")
    parser.add_argument("-v", "--verbose", action="store_true")
    sub = parser.add_subparsers(dest="command", required=True)

    p_collect = sub.add_parser("collect", help="crawl one store and write price changes")
    p_collect.add_argument("--store", required=True)
    p_collect.add_argument("--out-dir", default="out")
    p_collect.add_argument("--leaf", action="append", help="only this category path, e.g. /11/88/406/ (repeatable)")
    p_collect.add_argument("--max-leaves", type=int)
    p_collect.add_argument("--split-threshold", type=int, help="override the 2,400 split threshold (testing)")
    p_collect.set_defaults(func=cmd_collect)

    p_analyze = sub.add_parser("analyze", help="recompute price_stats for every active SKU")
    p_analyze.set_defaults(func=cmd_analyze)

    p_migrate = sub.add_parser("migrate", help="apply db/migrations/*.sql in order")
    p_migrate.set_defaults(func=cmd_migrate)

    p_sync = sub.add_parser("sync-stores", help="make the stores table match config/stores.yaml")
    p_sync.set_defaults(func=cmd_sync_stores)

    p_window = sub.add_parser("window-check", help="is today inside an events.yaml window (or its 7 lead days)?")
    p_window.add_argument("--date", help="YYYY-MM-DD, defaults to today in America/Managua")
    p_window.set_defaults(func=cmd_window_check)

    p_seed = sub.add_parser("dev-seed", help="export a small real sample as db/fixtures/dev_seed.sql")
    p_seed.add_argument("--out", default="db/fixtures/dev_seed.sql")
    p_seed.add_argument("--per-store", type=int, default=25)
    p_seed.set_defaults(func=cmd_dev_seed)
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    logging.basicConfig(
        level=logging.DEBUG if args.verbose else logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
        stream=sys.stderr,
    )
    logging.getLogger("httpx").setLevel(logging.WARNING)
    return args.func(args)
