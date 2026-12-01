import copy
from decimal import Decimal

from collector.normalize import canonical_sku, clean_name, deepest_category, normalize_product


def _offer(product, index=0):
    return product["items"][index]["sellers"][0]["commertialOffer"]


def test_sinsa_real_product_is_cleaned(sinsa_products):
    product, skus, issues = normalize_product("sinsa_ni", sinsa_products[0])

    assert product.product_id == "100397771"
    assert product.name == "CEMENTO GRIS CANAL 42.5KGS"
    assert product.link_text == "cemento-gris-canal-425kgs-100397771"
    assert product.category_path == "/Construcción/Cementos y repellos/Cemento Tipo Portlan/"
    assert len(skus) == 1
    assert skus[0].sku_id == "100397771"
    assert skus[0].position == 0
    assert skus[0].price == Decimal("522.57")
    assert skus[0].available is True
    assert not skus[0].name.startswith("&")
    assert issues == []


def test_siman_real_product_keeps_variant_order(siman_products):
    product, skus, _ = normalize_product("siman_ni", siman_products[0])

    assert product.product_id == "2003942"
    assert [(s.sku_id, s.position) for s in skus] == [("2003940", 0), ("2003926", 1)]
    assert skus[1].price == Decimal("2572.50")
    assert skus[1].list_price == Decimal("3675.00")


def test_out_of_stock_skus_keep_their_price(sinsa_products):
    out_of_stock = [p for p in sinsa_products if _offer(p)["AvailableQuantity"] == 0]
    assert out_of_stock, "fixture must contain a real out-of-stock SINSA product"

    _, skus, issues = normalize_product("sinsa_ni", out_of_stock[0])

    assert skus[0].available is False
    assert skus[0].price is not None and skus[0].price > 0
    assert skus[0].valid_offer is True
    assert issues == []


def test_out_of_stock_without_price_carries_the_last_price(sinsa_products):
    raw = sinsa_products[0]
    _offer(raw).update(Price=0, ListPrice=0, AvailableQuantity=0)

    _, skus, issues = normalize_product("sinsa_ni", raw)

    assert skus[0].price is None
    assert skus[0].available is False
    assert skus[0].valid_offer is True
    assert issues == []


def test_available_sku_with_zero_price_is_discarded(sinsa_products):
    raw = sinsa_products[0]
    _offer(raw).update(Price=0)

    _, skus, issues = normalize_product("sinsa_ni", raw)

    assert skus[0].valid_offer is False
    assert [i["kind"] for i in issues] == ["price_not_positive"]


def test_absurd_price_is_discarded(sinsa_products):
    raw = sinsa_products[0]
    _offer(raw).update(Price=10_000_001)

    _, skus, issues = normalize_product("sinsa_ni", raw)

    assert skus[0].valid_offer is False
    assert issues[0]["kind"] == "price_too_high"


def test_list_price_below_price_or_zero_falls_back_to_price(sinsa_products):
    raw = sinsa_products[0]
    _offer(raw).update(Price=100, ListPrice=90)
    _, below, _ = normalize_product("sinsa_ni", raw)
    _offer(raw).update(ListPrice=0)
    _, zero, _ = normalize_product("sinsa_ni", raw)

    assert below[0].list_price == Decimal("100.00")
    assert zero[0].list_price == Decimal("100.00")


def test_sku_without_seller_is_seen_but_not_priced(sinsa_products):
    raw = sinsa_products[0]
    raw["items"][0]["sellers"] = []

    _, skus, issues = normalize_product("sinsa_ni", raw)

    assert skus[0].valid_offer is False
    assert issues[0]["kind"] == "no_seller"


def with_marketplace_sellers(raw):
    own = raw["items"][0]["sellers"][0]
    cheaper = copy.deepcopy(own) | {"sellerId": "mkt1"}
    cheaper["commertialOffer"] = own["commertialOffer"] | {"Price": 400.0, "ListPrice": 450.0}
    no_stock = copy.deepcopy(own) | {"sellerId": "mkt2"}
    no_stock["commertialOffer"] = own["commertialOffer"] | {"Price": 300.0, "AvailableQuantity": 0}
    raw["items"][0]["sellers"] = [own, cheaper, no_stock]
    return raw


def test_first_seller_strategy_keeps_the_store_listing_and_warns_about_a_marketplace(sinsa_products):
    _, skus, issues = normalize_product("sinsa_ni", with_marketplace_sellers(sinsa_products[0]))

    assert skus[0].price == Decimal("522.57")
    assert issues[0] == {
        "level": "warning", "kind": "several_sellers", "product_id": "100397771",
        "sku_id": "100397771", "detail": "1,mkt1,mkt2",
    }


def test_cheapest_seller_strategy_takes_the_lowest_price_with_stock(sinsa_products):
    _, skus, issues = normalize_product("sinsa_ni", with_marketplace_sellers(sinsa_products[0]), "cheapest")

    assert (skus[0].price, skus[0].list_price) == (Decimal("400.00"), Decimal("450.00"))
    assert issues == []


def test_product_with_empty_name_is_skipped(sinsa_products):
    raw = sinsa_products[0]
    raw["productName"] = " & "

    product, skus, issues = normalize_product("sinsa_ni", raw)

    assert product is None and skus == []
    assert issues[0]["kind"] == "empty_name"


def test_helpers():
    assert clean_name("&&  CEMENTO ") == "CEMENTO"
    assert canonical_sku("000100397771") == "100397771"
    assert canonical_sku("000") == "0"
    assert deepest_category(["/A/", "/A/B/C/", "/A/B/"]) == "/A/B/C/"
    assert deepest_category([]) is None


def test_keeps_the_first_three_https_photos_of_each_sku(sinsa_products):
    raw = sinsa_products[0]
    raw["items"][0]["images"] = [
        {"imageUrl": "http://insecure.test/0.jpg"},
        {"imageUrl": "https://b2csinsa.vteximg.com.br/arquivos/ids/1/a.jpg"},
        {"imageUrl": None},
        {"imageUrl": "https://b2csinsa.vteximg.com.br/arquivos/ids/2/b.jpg"},
        {"imageUrl": "https://b2csinsa.vteximg.com.br/arquivos/ids/3/c.jpg"},
        {"imageUrl": "https://b2csinsa.vteximg.com.br/arquivos/ids/4/d.jpg"},
    ]

    _, skus, _ = normalize_product("sinsa_ni", raw)

    assert skus[0].image_urls == (
        "https://b2csinsa.vteximg.com.br/arquivos/ids/1/a.jpg",
        "https://b2csinsa.vteximg.com.br/arquivos/ids/2/b.jpg",
        "https://b2csinsa.vteximg.com.br/arquivos/ids/3/c.jpg",
    )


def test_a_sku_without_photos_has_none(sinsa_products):
    _, skus, _ = normalize_product("sinsa_ni", sinsa_products[0])
    assert skus[0].image_urls == ()
