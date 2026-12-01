"""One collector run for one store: crawl → normalize → write changes (docs/recolector.md)."""

from __future__ import annotations

import asyncio
import datetime as dt
import logging
import time
from dataclasses import dataclass, field
from pathlib import Path

import httpx

from . import db
from .archive import RawArchive, archive_path
from .config import Store
from .normalize import ProductRow, SkuRow, normalize_product
from .vtex import CrawlResult, Leaf, VtexClient, VtexError, collect_leaves, new_http_client

log = logging.getLogger(__name__)

PARTIAL_FAILURE_RATIO = 0.05


@dataclass
class Snapshot:
    """Deduplicated catalog of one run. Simán lists the same product under several leaves."""

    store_key: str
    seller_strategy: str = "first"
    products: dict[str, ProductRow] = field(default_factory=dict)
    skus: dict[str, SkuRow] = field(default_factory=dict)
    issues: list[dict] = field(default_factory=list)
    _slugs: dict[str, str] = field(default_factory=dict)
    _seen_product_ids: set[str] = field(default_factory=set)

    def add(self, raw: dict) -> bool:
        """Returns True when the product is new in this run (the raw archive keeps one copy)."""
        product_id = str(raw.get("productId", "")).strip()
        if product_id in self._seen_product_ids:
            return False
        self._seen_product_ids.add(product_id)
        product, skus, issues = normalize_product(self.store_key, raw, self.seller_strategy)
        self.issues.extend(issues)
        if product is None:
            return True
        owner = self._slugs.get(product.link_text)
        if owner is not None and owner != product.product_id:
            self.issues.append(
                {"level": "error", "kind": "duplicate_link_text", "product_id": product.product_id,
                 "detail": f"{product.link_text} already used by {owner}"}
            )
            return True
        self._slugs[product.link_text] = product.product_id
        self.products[product.product_id] = product
        for sku in skus:
            if sku.sku_id in self.skus:
                self.issues.append(
                    {"level": "warning", "kind": "duplicate_sku", "product_id": product.product_id,
                     "sku_id": sku.sku_id}
                )
                continue
            self.skus[sku.sku_id] = sku
        return True


def run_status(crawl: CrawlResult, limited: bool) -> str:
    if crawl.aborted or crawl.leaves_total == 0:
        return "failed"
    if crawl.leaves_failed == 0:
        return "partial" if limited else "success"
    if crawl.leaves_failed / crawl.leaves_total < PARTIAL_FAILURE_RATIO:
        return "partial"
    return "failed"


@dataclass
class CollectOptions:
    out_dir: Path = Path("out")
    leaf_paths: list[str] | None = None  # explicit subset, for local tests
    max_leaves: int | None = None
    split_threshold: int | None = None
    database_url: str | None = None
    client_kwargs: dict = field(default_factory=dict)  # VtexClient overrides (tests: no delays)


@dataclass
class CollectOutcome:
    run_id: int
    status: str
    counters: db.RunCounters
    archive_lines: int
    requests_made: int
    seconds: float
    products_deactivated: int = 0
    skus_deactivated: int = 0


async def crawl_store(
    store: Store, options: CollectOptions, archive: RawArchive, snapshot: Snapshot, http: httpx.AsyncClient
) -> tuple[CrawlResult, int]:
    kwargs = dict(options.client_kwargs)
    if options.split_threshold:
        kwargs["split_threshold"] = options.split_threshold
    client = VtexClient(store, http, **kwargs)
    try:
        tree = await client.fetch_tree()
    except VtexError as exc:
        crawl = CrawlResult(leaves_total=0, aborted=True)
        crawl.errors.append({"kind": "tree_failed", "detail": str(exc)[:300]})
        return crawl, client.requests_made

    leaves = collect_leaves(tree)
    if options.leaf_paths:
        wanted = set(options.leaf_paths)
        leaves = [leaf for leaf in leaves if leaf.path in wanted]
    if options.max_leaves is not None:
        leaves = leaves[: options.max_leaves]
    log.info("%s: %d leaves to crawl", store.key, len(leaves))

    def sink(leaf: Leaf, products: list[dict]) -> None:
        fetched_at = dt.datetime.now(dt.UTC).isoformat(timespec="seconds")
        for raw in products:
            if snapshot.add(raw):
                archive.write(leaf.path, fetched_at, raw)

    def progress(crawl: CrawlResult) -> None:
        log.info(
            "%s: %d/%d leaves (%d failed), %d products, %d requests",
            store.key,
            crawl.leaves_ok + crawl.leaves_failed,
            crawl.leaves_total,
            crawl.leaves_failed,
            len(snapshot.products),
            client.requests_made,
        )

    crawl = await client.crawl(leaves, sink, on_progress=progress)
    progress(crawl)
    return crawl, client.requests_made


def collect(store: Store, options: CollectOptions, http: httpx.AsyncClient | None = None) -> CollectOutcome:
    started = time.monotonic()
    with db.connect(options.database_url) as conn:
        db.ensure_store(conn, store)
        run_id, run_started_at = db.start_run(conn, store.key)
        conn.commit()
    log.info("%s: run %d started at %s", store.key, run_id, run_started_at.isoformat())

    snapshot = Snapshot(store_key=store.key, seller_strategy=store.seller)
    counters = db.RunCounters()
    limited = bool(options.leaf_paths) or options.max_leaves is not None
    status = "failed"
    errors: list[dict] = []
    archive = RawArchive(archive_path(options.out_dir, store.key), store.key)
    try:
        async def crawl_with_client():
            if http is not None:
                return await crawl_store(store, options, archive, snapshot, http)
            async with new_http_client() as own_http:
                return await crawl_store(store, options, archive, snapshot, own_http)

        crawl, requests_made = asyncio.run(crawl_with_client())
        archive.close()

        status = run_status(crawl, limited)
        errors = crawl.errors + snapshot.issues
        if limited:
            errors.append({"kind": "limited_run", "detail": f"{crawl.leaves_total} leaves only"})
        counters.categories_ok = crawl.leaves_ok
        counters.categories_fail = crawl.leaves_failed
        counters.products_seen = len(snapshot.products)
        counters.skus_seen = len(snapshot.skus)

        result = db.WriteResult(events_written=0)
        with db.connect(options.database_url) as conn:
            if snapshot.products:
                result = db.write_snapshot(
                    conn,
                    store_key=store.key,
                    run_id=run_id,
                    run_started_at=run_started_at,
                    products=snapshot.products.values(),
                    skus=snapshot.skus.values(),
                    apply_inactivity=status == "success",
                )
            counters.events_written = result.events_written
            db.finish_run(conn, run_id, status, counters, errors)
            conn.commit()
    except BaseException as exc:
        archive.close()
        errors.append({"kind": "run_crashed", "detail": f"{type(exc).__name__}: {exc}"[:300]})
        try:
            with db.connect(options.database_url) as conn:
                db.finish_run(conn, run_id, "failed", counters, errors)
                conn.commit()
        except Exception:
            log.exception("could not mark run %d as failed", run_id)
        raise

    outcome = CollectOutcome(
        run_id=run_id,
        status=status,
        counters=counters,
        archive_lines=archive.lines_written,
        requests_made=requests_made,
        seconds=round(time.monotonic() - started, 1),
        products_deactivated=result.products_deactivated,
        skus_deactivated=result.skus_deactivated,
    )
    log.info("%s: %s", store.key, outcome)
    return outcome
