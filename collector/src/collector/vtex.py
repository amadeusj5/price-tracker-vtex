"""Client for the public VTEX catalog API (docs/recolector.md#recorrido-de-vtex)."""

from __future__ import annotations

import asyncio
import logging
import os
import random
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from decimal import Decimal
from urllib.parse import quote

import httpx

from .config import Store

log = logging.getLogger(__name__)

# The workflow sets COLLECTOR_REPO_URL to the public repo, so the stores can see who is calling.
USER_AGENT = f"PriceTrackerVTEX/0.1 (+{os.environ.get('COLLECTOR_REPO_URL', 'https://github.com/amadeusj5/price-tracker-vtex')})"
SEARCH_PATH = "/api/catalog_system/pub/products/search"
TREE_PATH = "/api/catalog_system/pub/category/tree/4"

PAGE_SIZE = 50
# Verified 2026-11-30: VTEX rejects _from > 2500 ("Parameter _from can't be greater than 2500"),
# so the deepest reachable page is _from=2500&_to=2549 → at most 2,550 results per query.
MAX_FROM = 2500
MAX_REACHABLE = MAX_FROM + PAGE_SIZE
SPLIT_THRESHOLD = 2400
MAX_PRICE = Decimal("10000000")

RETRY_WAITS = (1.0, 4.0, 10.0)
CIRCUIT_BREAKER_CONSECUTIVE_FAILURES = 10


class VtexError(Exception):
    pass


@dataclass(frozen=True)
class Leaf:
    path: str  # "/12/45/310/": full id path, required by fq=C: (the bare id returns nothing)
    name: str


@dataclass
class LeafResult:
    leaf: Leaf
    ok: bool
    products_fetched: int = 0
    errors: list[dict] = field(default_factory=list)


@dataclass
class CrawlResult:
    leaves_total: int
    leaves_ok: int = 0
    leaves_failed: int = 0
    leaves_empty: int = 0
    aborted: bool = False
    errors: list[dict] = field(default_factory=list)


ProductSink = Callable[[Leaf, list[dict]], None]


def build_query(params: list[tuple[str, str | int]]) -> str:
    # VTEX answers 400 to "P:[0+TO+500]": spaces must travel as %20, which httpx's params= does not do.
    parts = [f"{key}={quote(str(value), safe='/:[]')}" for key, value in params]
    return "&".join(parts)


def parse_total(resources_header: str | None) -> int:
    if not resources_header or "/" not in resources_header:
        raise VtexError(f"missing or malformed 'resources' header: {resources_header!r}")
    return int(resources_header.rsplit("/", 1)[1])


def collect_leaves(tree: list[dict]) -> list[Leaf]:
    leaves: list[Leaf] = []

    def walk(node: dict, parent_ids: list[int]) -> None:
        ids = parent_ids + [node["id"]]
        children = node.get("children") or []
        if not children:
            # tree/4 stops at depth 4; a truncated node still works as a leaf because C: matches descendants.
            leaves.append(Leaf(path="/" + "/".join(str(i) for i in ids) + "/", name=node.get("name", "")))
            return
        for child in children:
            walk(child, ids)

    for department in tree:
        walk(department, [])
    return leaves


def format_price(value: Decimal) -> str:
    return f"{value:.3f}"


class VtexClient:
    def __init__(
        self,
        store: Store,
        http: httpx.AsyncClient,
        *,
        concurrency: int = 4,
        delay_range: tuple[float, float] = (0.3, 0.75),
        retry_waits: tuple[float, ...] = RETRY_WAITS,
        split_threshold: int = SPLIT_THRESHOLD,
    ) -> None:
        self.store = store
        self.http = http
        self.concurrency = concurrency
        self.delay_range = delay_range
        self.retry_waits = retry_waits
        self.split_threshold = split_threshold
        self._semaphore = asyncio.Semaphore(concurrency)
        self.requests_made = 0

    async def _get(self, path: str, params: list[tuple[str, str | int]] | None = None) -> httpx.Response:
        url = self.store.base_url + path
        if path == SEARCH_PATH and self.store.sales_channel is not None:
            params = [*(params or []), ("sc", self.store.sales_channel)]
        if params:
            url += "?" + build_query(params)
        attempt = 0
        while True:
            async with self._semaphore:
                await asyncio.sleep(random.uniform(*self.delay_range))
                self.requests_made += 1
                try:
                    response = await self.http.get(url)
                except (httpx.TimeoutException, httpx.TransportError) as exc:
                    failure = f"{type(exc).__name__}: {exc}"
                else:
                    if response.status_code in (200, 206):
                        return response
                    if response.status_code != 429 and response.status_code < 500:
                        raise VtexError(f"HTTP {response.status_code} for {url}: {response.text[:200]}")
                    failure = f"HTTP {response.status_code}"
            if attempt >= len(self.retry_waits):
                raise VtexError(f"giving up on {url} after {attempt} retries: {failure}")
            wait = self.retry_waits[attempt] * random.uniform(1.0, 1.25)
            log.warning("retrying %s in %.1fs (%s)", url, wait, failure)
            attempt += 1
            await asyncio.sleep(wait)

    async def fetch_tree(self) -> list[dict]:
        response = await self._get(TREE_PATH)
        return response.json()

    async def count(self, fqs: list[str]) -> int:
        params: list[tuple[str, str | int]] = [("fq", fq) for fq in fqs]
        response = await self._get(SEARCH_PATH, params + [("_from", 0), ("_to", 0)])
        return parse_total(response.headers.get("resources"))

    async def fetch_page(self, fqs: list[str], start: int) -> tuple[list[dict], int]:
        """One page of up to 50 products and the query's total from the 'resources' header."""
        params: list[tuple[str, str | int]] = [("fq", fq) for fq in fqs]
        params += [("_from", start), ("_to", start + PAGE_SIZE - 1)]
        response = await self._get(SEARCH_PATH, params)
        data = response.json()
        if not isinstance(data, list):
            raise VtexError(f"unexpected search payload: {str(data)[:200]}")
        return data, parse_total(response.headers.get("resources"))

    async def highest_price(self, category_fq: str) -> Decimal:
        """Upper bound for price slicing, so bisection starts near the data instead of at C$10M."""
        params: list[tuple[str, str | int]] = [("fq", category_fq), ("O", "OrderByPriceDESC")]
        params += [("_from", 0), ("_to", 0)]
        response = await self._get(SEARCH_PATH, params)
        prices = [
            Decimal(str(seller["commertialOffer"]["Price"]))
            for product in response.json()
            for item in product.get("items", [])
            for seller in item.get("sellers", [])[:1]
            if seller.get("commertialOffer", {}).get("Price")
        ]
        if not prices:
            return MAX_PRICE
        return min(max(prices).quantize(Decimal("1")) + 1, MAX_PRICE)

    async def fetch_all(self, fqs: list[str], total: int, first_page: list[dict] | None = None) -> list[dict]:
        products: list[dict] = list(first_page or [])
        start = PAGE_SIZE if first_page is not None else 0
        if first_page is not None and len(first_page) < PAGE_SIZE:
            return products
        reachable = min(total, MAX_REACHABLE)
        while start < reachable:
            page, _ = await self.fetch_page(fqs, start)
            products.extend(page)
            if len(page) < PAGE_SIZE:
                break
            start += PAGE_SIZE
        return products

    async def _price_slices(
        self, category_fq: str, low: Decimal, high: Decimal, errors: list[dict], leaf: Leaf
    ) -> list[tuple[list[str], int]]:
        fqs = [category_fq, f"P:[{format_price(low)} TO {format_price(high)}]"]
        total = await self.count(fqs)
        if total <= self.split_threshold:
            return [(fqs, total)] if total else []
        if high - low < Decimal("0.02"):
            # Seen on SINSA: ~1,070 ceramic products sit in VTEX's price index at ~0, so price cannot
            # split them. That only loses data when the slice is past the reachable window.
            if total > MAX_REACHABLE:
                errors.append(
                    {"kind": "split_unresolvable", "leaf": leaf.path,
                     "detail": f"{total} products at {low}–{high}, only {MAX_REACHABLE} reachable"}
                )
            return [(fqs, total)]
        # Midpoints end in .005 so no 2-decimal price sits on a boundary (no gaps, no double counting).
        middle = (low + high) / 2
        middle = middle.quantize(Decimal("0.01")) + Decimal("0.005")
        lower = await self._price_slices(category_fq, low, middle, errors, leaf)
        upper = await self._price_slices(category_fq, middle, high, errors, leaf)
        return lower + upper

    async def crawl_leaf(self, leaf: Leaf, sink: ProductSink) -> LeafResult:
        result = LeafResult(leaf=leaf, ok=False)
        category_fq = f"C:{leaf.path}"
        # The first page doubles as the count: its 'resources' header carries the leaf total.
        first_page, total = await self.fetch_page([category_fq], 0)
        if total == 0:
            result.ok = True
            return result
        if total <= self.split_threshold:
            products = await self.fetch_all([category_fq], total, first_page=first_page)
            result.products_fetched = len(products)
            sink(leaf, products)
            result.ok = True
            return result

        highest = await self.highest_price(category_fq)
        slices = await self._price_slices(category_fq, Decimal("0"), highest, result.errors, leaf)
        sliced_total = sum(count for _, count in slices)
        if sliced_total != total:
            result.errors.append(
                {
                    "kind": "split_mismatch",
                    "leaf": leaf.path,
                    "detail": f"leaf total {total}, sum of price slices {sliced_total}",
                }
            )
        for fqs, slice_total in slices:
            products = await self.fetch_all(fqs, slice_total)
            result.products_fetched += len(products)
            sink(leaf, products)
        result.ok = True
        return result

    async def crawl(
        self,
        leaves: list[Leaf],
        sink: ProductSink,
        on_progress: Callable[[CrawlResult], Awaitable[None] | None] | None = None,
    ) -> CrawlResult:
        crawl = CrawlResult(leaves_total=len(leaves))
        queue: asyncio.Queue[Leaf] = asyncio.Queue()
        for leaf in leaves:
            queue.put_nowait(leaf)
        consecutive_failures = 0

        async def worker() -> None:
            nonlocal consecutive_failures
            while not crawl.aborted:
                try:
                    leaf = queue.get_nowait()
                except asyncio.QueueEmpty:
                    return
                try:
                    leaf_result = await self.crawl_leaf(leaf, sink)
                except Exception as exc:  # one broken leaf must not sink the whole store
                    leaf_result = LeafResult(leaf=leaf, ok=False)
                    leaf_result.errors.append({"kind": "leaf_failed", "leaf": leaf.path, "detail": str(exc)[:300]})
                crawl.errors.extend(leaf_result.errors)
                if leaf_result.ok:
                    consecutive_failures = 0
                    crawl.leaves_ok += 1
                    if leaf_result.products_fetched == 0:
                        crawl.leaves_empty += 1
                else:
                    consecutive_failures += 1
                    crawl.leaves_failed += 1
                    if consecutive_failures >= CIRCUIT_BREAKER_CONSECUTIVE_FAILURES:
                        crawl.aborted = True
                        crawl.errors.append(
                            {"kind": "circuit_breaker", "detail": f"{consecutive_failures} leaves failed in a row"}
                        )
                done = crawl.leaves_ok + crawl.leaves_failed
                if on_progress and done % 25 == 0:
                    maybe = on_progress(crawl)
                    if asyncio.iscoroutine(maybe):
                        await maybe

        await asyncio.gather(*(worker() for _ in range(self.concurrency)))
        return crawl


def new_http_client(timeout: float = 20.0) -> httpx.AsyncClient:
    return httpx.AsyncClient(
        headers={"User-Agent": USER_AGENT, "Accept": "application/json"},
        timeout=timeout,
        follow_redirects=True,
    )
