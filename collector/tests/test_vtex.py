import asyncio
import re
from urllib.parse import parse_qs, urlsplit

import httpx
import pytest
import dataclasses

from collector.config import Store
from collector.vtex import (
    Leaf,
    VtexClient,
    VtexError,
    build_query,
    collect_leaves,
    parse_total,
)

STORE = Store(
    key="test_ni", name="Test", country="NI", currency="NIO", base_url="https://shop.test",
    hosts=("shop.test",), platform="vtex", variants=False, sales_channel=None, active=True,
)


def make_products(count, start=0, price=100.0):
    return [
        {
            "productId": str(1000 + start + i),
            "productName": f"Product {start + i}",
            "linkText": f"product-{start + i}",
            "categories": ["/A/"],
            "items": [{"itemId": str(1000 + start + i), "sellers": [
                {"sellerId": "1", "commertialOffer": {"Price": price, "ListPrice": price, "AvailableQuantity": 1}}
            ]}],
        }
        for i in range(count)
    ]


def fake_catalog(leaf_totals: dict[str, int], requests: list[str] | None = None, price_of=None):
    """A VTEX search endpoint over synthetic products, honouring C:, P:, _from/_to and 'resources'."""
    catalog = {}
    offset = 0
    for path, total in leaf_totals.items():
        products = make_products(total, start=offset)
        if price_of:
            for index, product in enumerate(products):
                product["items"][0]["sellers"][0]["commertialOffer"]["Price"] = price_of(index)
        catalog[path] = products
        offset += total

    def handler(request: httpx.Request) -> httpx.Response:
        if requests is not None:
            requests.append(str(request.url))
        query = parse_qs(urlsplit(str(request.url)).query)
        products = []
        for fq in query.get("fq", []):
            if fq.startswith("C:"):
                products = list(catalog.get(fq[2:], []))
        for fq in query.get("fq", []):
            match = re.fullmatch(r"P:\[([\d.]+) TO ([\d.]+)\]", fq)
            if match:
                low, high = float(match[1]), float(match[2])
                products = [
                    p for p in products
                    if low <= p["items"][0]["sellers"][0]["commertialOffer"]["Price"] <= high
                ]
        if query.get("O") == ["OrderByPriceDESC"]:
            products.sort(key=lambda p: -p["items"][0]["sellers"][0]["commertialOffer"]["Price"])
        start, end = int(query["_from"][0]), int(query["_to"][0])
        page = products[start : end + 1]
        headers = {"resources": f"{start}-{end}/{len(products)}"}
        return httpx.Response(206, json=page, headers=headers)

    return handler


def client_for(handler, store=STORE, **kwargs):
    http = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    return VtexClient(store, http, delay_range=(0, 0), retry_waits=(0, 0, 0), **kwargs)


def test_build_query_encodes_spaces_as_percent_20():
    assert build_query([("fq", "P:[0 TO 500]"), ("_from", 0)]) == "fq=P:[0%20TO%20500]&_from=0"


def test_parse_total():
    assert parse_total("0-49/2027") == 2027
    with pytest.raises(VtexError):
        parse_total(None)


def test_collect_leaves_uses_full_id_paths_at_any_depth(siman_tree):
    paths = [leaf.path for leaf in collect_leaves(siman_tree)]

    assert "/1/64/103/" in paths
    assert "/3/63/597/903/" in paths
    assert "/432/" in paths
    assert "/1/64/" not in paths


def test_crawl_leaf_paginates_in_pages_of_50():
    requests = []
    client = client_for(fake_catalog({"/1/2/3/": 120}, requests))
    received = []

    result = asyncio.run(client.crawl_leaf(Leaf("/1/2/3/", "x"), lambda leaf, ps: received.extend(ps)))

    assert result.ok and result.products_fetched == 120
    assert len({p["productId"] for p in received}) == 120
    assert [parse_qs(urlsplit(r).query)["_from"][0] for r in requests] == ["0", "50", "100"]
    assert all("sc=" not in r for r in requests)
    assert all("fq=C:/1/2/3/" in r for r in requests)


def test_big_leaf_is_split_by_price_without_losing_products():
    client = client_for(fake_catalog({"/9/": 5000}, price_of=lambda i: 10 + i * 0.37), split_threshold=2400)
    received = []

    result = asyncio.run(client.crawl_leaf(Leaf("/9/", "big"), lambda leaf, ps: received.extend(ps)))

    assert result.ok
    assert len({p["productId"] for p in received}) == 5000
    assert result.errors == []


def test_split_mismatch_is_reported():
    base = fake_catalog({"/9/": 3000}, price_of=lambda i: 10 + i)

    def handler(request):
        response = base(request)
        if "P:" not in str(request.url):
            total = parse_total(response.headers["resources"])
            response.headers["resources"] = f"0-0/{total + 5}"
        return response

    result = asyncio.run(client_for(handler).crawl_leaf(Leaf("/9/", "big"), lambda leaf, ps: None))

    assert [e["kind"] for e in result.errors] == ["split_mismatch"]


def test_retries_on_429_and_5xx_then_succeeds():
    calls = {"n": 0}
    good = fake_catalog({"/1/": 3})

    def handler(request):
        calls["n"] += 1
        if calls["n"] == 1:
            return httpx.Response(429)
        if calls["n"] == 2:
            return httpx.Response(503)
        return good(request)

    assert asyncio.run(client_for(handler).count(["C:/1/"])) == 3
    assert calls["n"] == 3


def test_gives_up_after_three_retries():
    calls = {"n": 0}

    def handler(request):
        calls["n"] += 1
        return httpx.Response(500)

    with pytest.raises(VtexError):
        asyncio.run(client_for(handler).count(["C:/1/"]))
    assert calls["n"] == 4


def test_client_errors_are_not_retried():
    calls = {"n": 0}

    def handler(request):
        calls["n"] += 1
        return httpx.Response(401, text="unauthorized")

    with pytest.raises(VtexError):
        asyncio.run(client_for(handler).count(["C:/1/"]))
    assert calls["n"] == 1


def test_timeouts_are_retried():
    calls = {"n": 0}
    good = fake_catalog({"/1/": 2})

    def handler(request):
        calls["n"] += 1
        if calls["n"] == 1:
            raise httpx.ReadTimeout("slow", request=request)
        return good(request)

    assert asyncio.run(client_for(handler).count(["C:/1/"])) == 2


def test_circuit_breaker_aborts_after_ten_failed_leaves_in_a_row():
    def handler(request):
        return httpx.Response(500)

    leaves = [Leaf(f"/{i}/", str(i)) for i in range(30)]
    result = asyncio.run(client_for(handler, concurrency=1).crawl(leaves, lambda leaf, ps: None))

    assert result.aborted
    assert result.leaves_failed == 10
    assert result.errors[-1]["kind"] == "circuit_breaker"


def test_failures_below_the_breaker_keep_crawling():
    good = fake_catalog({f"/{i}/": 1 for i in range(20)})

    def handler(request):
        if "C:/3/" in str(request.url):
            return httpx.Response(500)
        return good(request)

    leaves = [Leaf(f"/{i}/", str(i)) for i in range(20)]
    result = asyncio.run(client_for(handler).crawl(leaves, lambda leaf, ps: None))

    assert not result.aborted
    assert (result.leaves_ok, result.leaves_failed) == (19, 1)



def test_a_configured_sales_channel_is_sent_on_searches_only():
    requests = []
    store = dataclasses.replace(STORE, sales_channel="2")
    client = client_for(fake_catalog({"/1/2/3/": 10}, requests), store=store)

    asyncio.run(client.crawl_leaf(Leaf("/1/2/3/", "x"), lambda leaf, ps: None))
    tree_request = []
    tree_client = client_for(lambda request: tree_request.append(str(request.url)) or httpx.Response(200, json=[]), store)
    asyncio.run(tree_client.fetch_tree())

    assert requests and all(parse_qs(urlsplit(r).query)["sc"] == ["2"] for r in requests)
    assert "sc=" not in tree_request[0]
