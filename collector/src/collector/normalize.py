"""Cleans VTEX products into rows for products/skus (docs/recolector.md#normalización)."""

from __future__ import annotations

import re
from dataclasses import dataclass
from decimal import Decimal

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from .vtex import MAX_PRICE

CENT = Decimal("0.01")


class CommertialOffer(BaseModel):
    model_config = ConfigDict(extra="ignore")
    Price: float | None = None
    ListPrice: float | None = None
    AvailableQuantity: int | None = 0


class Seller(BaseModel):
    model_config = ConfigDict(extra="ignore")
    sellerId: str
    commertialOffer: CommertialOffer


class Image(BaseModel):
    model_config = ConfigDict(extra="ignore")
    imageUrl: str | None = None


class Item(BaseModel):
    model_config = ConfigDict(extra="ignore")
    itemId: str
    name: str | None = None
    ean: str | None = None
    images: list[Image] = Field(default_factory=list)
    sellers: list[Seller] = Field(default_factory=list)


class Product(BaseModel):
    model_config = ConfigDict(extra="ignore")
    productId: str
    productName: str | None = None
    brand: str | None = None
    linkText: str | None = None
    categories: list[str] = Field(default_factory=list)
    items: list[Item] = Field(default_factory=list)


@dataclass(frozen=True)
class ProductRow:
    store_key: str
    product_id: str
    link_text: str
    name: str
    brand: str | None
    category_path: str | None


@dataclass(frozen=True)
class SkuRow:
    store_key: str
    product_id: str
    sku_id: str
    name: str
    ean: str | None
    position: int
    # None with available=False means "out of stock, VTEX sent no price": the last known price is kept.
    price: Decimal | None
    list_price: Decimal | None
    available: bool
    # False: the SKU was seen (last_checked_at moves) but its offer is unusable, so no event is written.
    valid_offer: bool
    image_urls: tuple[str, ...] = ()


MAX_IMAGES = 3


def image_urls(item: Item) -> tuple[str, ...]:
    """The first photos of a SKU, https only: the landing shows them as thumbnails."""
    urls = [image.imageUrl.strip() for image in item.images if image.imageUrl]
    return tuple(url for url in urls if url.startswith("https://"))[:MAX_IMAGES]


def clean_name(value: str | None) -> str:
    return re.sub(r"^[&\s]+", "", value or "").strip()


def canonical_sku(value: str) -> str:
    return value.strip().lstrip("0") or "0"


def _blank_to_none(value: str | None) -> str | None:
    if value is None:
        return None
    value = value.strip()
    return value or None


def deepest_category(categories: list[str]) -> str | None:
    if not categories:
        return None
    return max(categories, key=lambda path: path.strip("/").count("/"))


def _money(value: float | None) -> Decimal | None:
    if value is None:
        return None
    return Decimal(str(value)).quantize(CENT)


def _issue(kind: str, product_id: str, sku_id: str | None = None, detail: str | None = None, level: str = "error"):
    issue = {"level": level, "kind": kind, "product_id": product_id}
    if sku_id is not None:
        issue["sku_id"] = sku_id
    if detail is not None:
        issue["detail"] = detail
    return issue


def pick_seller(sellers: list[Seller], strategy: str) -> Seller:
    """first: the store's own listing (sellers[0]). cheapest: the lowest positive price among sellers with stock."""
    if strategy == "cheapest":
        in_stock = [
            seller
            for seller in sellers
            if (seller.commertialOffer.AvailableQuantity or 0) > 0 and (_money(seller.commertialOffer.Price) or 0) > 0
        ]
        if in_stock:
            return min(in_stock, key=lambda seller: _money(seller.commertialOffer.Price))
    return sellers[0]


def normalize_sku(
    store_key: str, product_id: str, product_name: str, position: int, item: Item, seller_strategy: str = "first"
):
    issues: list[dict] = []
    sku_id = canonical_sku(item.itemId)
    name = clean_name(item.name) or product_name
    base = dict(
        store_key=store_key,
        product_id=product_id,
        sku_id=sku_id,
        name=name,
        ean=_blank_to_none(item.ean),
        position=position,
        image_urls=image_urls(item),
    )
    unusable = SkuRow(**base, price=None, list_price=None, available=False, valid_offer=False)

    if not item.sellers:
        issues.append(_issue("no_seller", product_id, sku_id))
        return unusable, issues
    seller = pick_seller(item.sellers, seller_strategy)
    if seller_strategy == "first" and len(item.sellers) > 1:
        # A marketplace listing: worth switching the store to seller: cheapest.
        seller_ids = ",".join(s.sellerId for s in item.sellers)
        issues.append(_issue("several_sellers", product_id, sku_id, seller_ids, level="warning"))

    offer = seller.commertialOffer
    price = _money(offer.Price)
    list_price = _money(offer.ListPrice)
    available = (offer.AvailableQuantity or 0) > 0

    if price is None or price <= 0:
        if not available:
            row = SkuRow(**base, price=None, list_price=None, available=False, valid_offer=True)
            return row, issues
        issues.append(_issue("price_not_positive", product_id, sku_id, str(price)))
        return unusable, issues
    if price > MAX_PRICE:
        issues.append(_issue("price_too_high", product_id, sku_id, str(price)))
        return unusable, issues
    if list_price is None or list_price <= 0 or list_price < price or list_price > MAX_PRICE:
        list_price = price

    row = SkuRow(**base, price=price, list_price=list_price, available=available, valid_offer=True)
    return row, issues


def normalize_product(
    store_key: str, raw: dict, seller_strategy: str = "first"
) -> tuple[ProductRow | None, list[SkuRow], list[dict]]:
    try:
        product = Product.model_validate(raw)
    except ValidationError as exc:
        product_id = str(raw.get("productId", "?"))
        return None, [], [_issue("invalid_product", product_id, detail=str(exc)[:300])]

    product_id = product.productId.strip()
    name = clean_name(product.productName)
    link_text = (product.linkText or "").strip()
    if not name:
        return None, [], [_issue("empty_name", product_id)]
    if not link_text:
        return None, [], [_issue("empty_link_text", product_id)]
    if not product.items:
        return None, [], [_issue("no_items", product_id, level="warning")]

    product_row = ProductRow(
        store_key=store_key,
        product_id=product_id,
        link_text=link_text,
        name=name,
        brand=_blank_to_none(product.brand),
        category_path=deepest_category(product.categories),
    )
    sku_rows: list[SkuRow] = []
    issues: list[dict] = []
    for position, item in enumerate(product.items):
        row, sku_issues = normalize_sku(store_key, product_id, name, position, item, seller_strategy)
        sku_rows.append(row)
        issues.extend(sku_issues)
    return product_row, sku_rows, issues
