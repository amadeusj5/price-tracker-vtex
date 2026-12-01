"""Inspects a store's public VTEX endpoints and drafts its config/stores.yaml entry (docs/recolector.md)."""

from __future__ import annotations

import re
import sysconfig
import zoneinfo
from dataclasses import dataclass, field
from pathlib import Path
from urllib.parse import urlsplit

import httpx
import yaml

from .vtex import PAGE_SIZE, SEARCH_PATH, TREE_PATH, VtexError, collect_leaves, parse_total

GALLERY_CLASS = re.compile(r"vtex-store-components-3-x-productImagesContainer(?:--[\w-]+)?")
RUNTIME_FIELDS = {
    "currency": re.compile(r'"currency"\s*:\s*"([A-Z]{3})"'),
    "locale": re.compile(r'"locale"\s*:\s*"([a-z]{2}-[A-Z]{2})"'),
}
# More than this share of SKUs listed by several sellers suggests a marketplace: price by the cheapest seller.
MARKETPLACE_SHARE = 0.1


@dataclass
class ProbeReport:
    base_url: str
    is_vtex: bool = False
    leaves: int = 0
    products: int = 0
    sales_channel: str | None = None
    currency: str | None = None
    locale: str | None = None
    timezone: str | None = None
    variants: bool = False
    several_sellers_share: float = 0.0
    vtex_io: bool = False
    gallery_candidates: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)

    @property
    def country(self) -> str | None:
        return self.locale.split("-")[1] if self.locale else None

    @property
    def seller(self) -> str:
        return "cheapest" if self.several_sellers_share > MARKETPLACE_SHARE else "first"


def timezones_of(country: str) -> list[str]:
    """IANA zones of a country, from the zone tables that ship with the system tz database or tzdata."""
    directories = [*zoneinfo.TZPATH, str(Path(sysconfig.get_paths()["purelib"]) / "tzdata" / "zoneinfo")]
    for directory in directories:
        for table_name in ("zone1970.tab", "zone.tab"):
            table = Path(directory) / table_name
            if not table.exists():
                continue
            zones = []
            for line in table.read_text(encoding="utf-8").splitlines():
                if line.startswith("#"):
                    continue
                columns = line.split("\t")
                if len(columns) >= 3 and country in columns[0].split(","):
                    zones.append(columns[2])
            return zones
    return []


def suggest_key(host: str, country: str | None) -> str:
    # The brand is the first label that is not a prefix, a generic suffix or a two-letter country or language code.
    labels = [
        label for label in host.split(".") if label not in ("www", "com", "net", "store", "shop") and len(label) > 2
    ]
    name = re.sub(r"[^a-z0-9]", "", labels[0].lower()) if labels else "store"
    return f"{name}_{country.lower()}" if country else name


def _search(http: httpx.Client, base_url: str, params: dict) -> httpx.Response:
    return http.get(base_url + SEARCH_PATH, params=params)


def probe_store(base_url: str, http: httpx.Client) -> ProbeReport:
    base_url = base_url.rstrip("/")
    report = ProbeReport(base_url=base_url)

    tree = http.get(base_url + TREE_PATH)
    try:
        payload = tree.json() if tree.status_code == 200 else None
    except ValueError:
        payload = None
    if not isinstance(payload, list):
        report.warnings.append(f"{TREE_PATH} did not answer a category list (HTTP {tree.status_code}): not VTEX?")
        return report
    report.is_vtex = True
    report.leaves = len(collect_leaves(payload))

    first_page = {"_from": 0, "_to": PAGE_SIZE - 1}
    response = _search(http, base_url, first_page)
    if response.status_code not in (200, 206):
        with_channel = _search(http, base_url, {**first_page, "sc": 1})
        if with_channel.status_code in (200, 206):
            report.sales_channel = "1"
            report.warnings.append(f"search answers {response.status_code} without sc; sc=1 works")
            response = with_channel
        else:
            report.warnings.append(f"search answers {response.status_code} with and without sc")
            return report
    try:
        report.products = parse_total(response.headers.get("resources"))
    except VtexError:
        report.warnings.append("search has no 'resources' header: the product total is unknown")
    products = response.json() if isinstance(response.json(), list) else []

    items = [item for product in products for item in product.get("items", [])]
    report.variants = any(len(product.get("items", [])) > 1 for product in products)
    if items:
        several = sum(1 for item in items if len(item.get("sellers", [])) > 1)
        report.several_sellers_share = several / len(items)

    link_text = next((product.get("linkText") for product in products if product.get("linkText")), None)
    if link_text:
        _read_product_page(http, f"{base_url}/{link_text}/p", report)
    else:
        report.warnings.append("no product to open: currency, locale and gallery were not checked")

    if report.country:
        zones = timezones_of(report.country)
        if zones:
            report.timezone = zones[0]
            if len(zones) > 1:
                report.warnings.append(f"{report.country} has several timezones ({', '.join(zones)}): check timezone")
    if report.timezone is None:
        report.warnings.append("timezone unknown: set it by hand")
    return report


def _read_product_page(http: httpx.Client, url: str, report: ProbeReport) -> None:
    page = http.get(url)
    if page.status_code != 200:
        report.warnings.append(f"product page {url} answered {page.status_code}")
        return
    html = page.text
    report.vtex_io = 'data-varname="__STATE__"' in html
    if not report.vtex_io:
        report.warnings.append("no __STATE__ in the product page (VTEX legacy?): the extension falls back to JSON-LD")
    for name, pattern in RUNTIME_FIELDS.items():
        match = pattern.search(html)
        if match:
            setattr(report, name, match.group(1))
        else:
            report.warnings.append(f"{name} not found in the product page: set it by hand")
    # VTEX renders the gallery in the browser: the server HTML only has the theme's CSS, so its modifiers are
    # candidates to check in the browser, not a verified selector.
    report.gallery_candidates = sorted(
        "." + name for name in set(GALLERY_CLASS.findall(html)) if name.count("--") == 1
    )
    if report.gallery_candidates:
        report.warnings.append(
            "gallery modifiers in the theme CSS: " + ", ".join(report.gallery_candidates)
            + ". The generic gallery selector is used; set extension.gallery after checking one in the browser"
        )


def store_entry(report: ProbeReport) -> dict:
    host = urlsplit(report.base_url).hostname or ""
    hosts = [host, host.removeprefix("www.")] if host.startswith("www.") else [host]
    entry = {
        "key": suggest_key(host, report.country),
        "name": host.removeprefix("www."),
        "country": report.country or "XX",
        "currency": report.currency or "XXX",
        "timezone": report.timezone or "UTC",
        "locale": report.locale or "es",
        "base_url": report.base_url,
        "hosts": hosts,
        "platform": "vtex",
        "variants": report.variants,
        "seller": report.seller,
        "sales_channel": report.sales_channel,
        "active": False,
    }
    return entry


def render(report: ProbeReport) -> str:
    lines = [
        f"# probe {report.base_url}",
        f"# VTEX: {'yes' if report.is_vtex else 'no'} · VTEX IO: {'yes' if report.vtex_io else 'no'}"
        f" · leaves: {report.leaves} · products: {report.products}"
        f" · SKUs with several sellers: {report.several_sellers_share:.0%}",
    ]
    lines += [f"# warning: {warning}" for warning in report.warnings]
    if not report.is_vtex:
        return "\n".join(lines) + "\n"
    lines.append("# Review name and key, then add under stores: and set active: true.")
    entry = yaml.safe_dump([store_entry(report)], allow_unicode=True, sort_keys=False)
    return "\n".join(lines) + "\n" + entry
