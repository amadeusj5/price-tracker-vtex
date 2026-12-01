import httpx
from collector.probe import probe_store, render, store_entry, suggest_key

TREE = [{"id": 1, "name": "A", "children": [{"id": 2, "name": "B", "children": []}, {"id": 3, "name": "C", "children": []}]}]
PAGE = (
    '<html><template data-varname="__STATE__"><script>{}</script></template>'
    '<script>__RUNTIME__ = {"culture":{"currency":"USD","locale":"es-SV","country":"SLV"}}</script>'
    "<style>.vtex-store-components-3-x-productImagesContainer--pdp{}"
    ".vtex-store-components-3-x-productImagesContainer--pdp--zoom{}</style></html>"
)


def offer(price):
    return {"Price": price, "ListPrice": price, "AvailableQuantity": 5}


def product(link, items):
    return {"productId": link, "linkText": link, "items": items}


def item(*prices):
    return {"itemId": "1", "sellers": [{"sellerId": str(i), "commertialOffer": offer(p)} for i, p in enumerate(prices)]}


def vtex_store(products, needs_sc=False):
    requests = []

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(str(request.url))
        if request.url.path.endswith("/category/tree/4"):
            return httpx.Response(200, json=TREE)
        if request.url.path.endswith("/products/search"):
            if needs_sc and "sc" not in request.url.params:
                return httpx.Response(401)
            return httpx.Response(206, json=products, headers={"resources": f"0-49/{len(products)}"})
        if request.url.path.endswith("/p"):
            return httpx.Response(200, text=PAGE)
        return httpx.Response(404)

    return httpx.Client(transport=httpx.MockTransport(handler)), requests


def test_reads_a_vtex_store_and_drafts_its_entry():
    http, _ = vtex_store([product("camisa", [item(10.0), item(12.0)]), product("pantalon", [item(20.0)])])

    report = probe_store("https://www.demo.com.sv/", http)
    entry = store_entry(report)

    assert (report.is_vtex, report.vtex_io, report.leaves, report.products) == (True, True, 2, 2)
    assert entry["key"] == "demo_sv"
    assert (entry["country"], entry["currency"], entry["locale"]) == ("SV", "USD", "es-SV")
    assert entry["timezone"] == "America/El_Salvador"
    assert entry["variants"] is True
    assert entry["seller"] == "first"
    assert entry["sales_channel"] is None
    assert entry["active"] is False
    assert entry["hosts"] == ["www.demo.com.sv", "demo.com.sv"]
    assert report.gallery_candidates == [".vtex-store-components-3-x-productImagesContainer--pdp"]


def test_marketplace_listings_suggest_the_cheapest_seller():
    http, _ = vtex_store([product("a", [item(10.0, 9.0)]), product("b", [item(5.0, 4.0)])])

    assert store_entry(probe_store("https://shop.test", http))["seller"] == "cheapest"


def test_falls_back_to_sales_channel_1_when_search_refuses_without_it():
    http, requests = vtex_store([product("a", [item(10.0)])], needs_sc=True)

    report = probe_store("https://shop.test", http)

    assert report.sales_channel == "1"
    assert any("sc=1" in url for url in requests)


def test_a_site_that_is_not_vtex_gets_no_entry():
    http = httpx.Client(transport=httpx.MockTransport(lambda request: httpx.Response(404, text="nope")))

    report = probe_store("https://example.com", http)

    assert report.is_vtex is False
    assert "- key:" not in render(report)


def test_suggested_key_skips_prefixes_and_country_codes():
    assert suggest_key("www.sinsa.com.ni", "NI") == "sinsa_ni"
    assert suggest_key("ni.siman.com", "NI") == "siman_ni"
