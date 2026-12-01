from __future__ import annotations

import datetime as dt
import os
from dataclasses import dataclass
from pathlib import Path
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import yaml

REPO_ROOT = Path(os.environ.get("PTN_REPO_ROOT") or Path(__file__).resolve().parents[3])
CONFIG_DIR = REPO_ROOT / "config"
MIGRATIONS_DIR = REPO_ROOT / "db" / "migrations"


@dataclass(frozen=True)
class Store:
    key: str
    name: str
    country: str
    currency: str
    base_url: str
    hosts: tuple[str, ...]
    platform: str
    variants: bool
    sales_channel: str | None
    active: bool
    timezone: str = "UTC"
    locale: str = "es"
    seller: str = "first"


@dataclass(frozen=True)
class Event:
    name: str
    start: dt.date
    end: dt.date
    countries: tuple[str, ...] = ()

    def applies_to(self, country: str) -> bool:
        return not self.countries or country in self.countries


@dataclass(frozen=True)
class AnalysisConfig:
    median_window_days: int
    median_exclude_last_days: int
    list_price_recent_days: int
    list_price_reference_days: int
    day_timezone: str


def _read_yaml(file_name: str, config_dir: Path) -> dict:
    with open(config_dir / file_name, encoding="utf-8") as handle:
        return yaml.safe_load(handle) or {}


def load_stores(config_dir: Path = CONFIG_DIR) -> list[Store]:
    raw = _read_yaml("stores.yaml", config_dir)
    stores = []
    for entry in raw.get("stores", []):
        stores.append(
            Store(
                key=entry["key"],
                name=entry["name"],
                country=entry["country"],
                currency=entry["currency"],
                base_url=entry["base_url"].rstrip("/"),
                hosts=tuple(entry["hosts"]),
                platform=entry["platform"],
                variants=bool(entry["variants"]),
                sales_channel=_optional_str(entry.get("sales_channel")),
                active=bool(entry.get("active", True)),
                timezone=_valid_timezone(entry["timezone"], entry["key"]),
                locale=str(entry["locale"]),
                seller=_valid_seller(entry.get("seller", "first"), entry["key"]),
            )
        )
    return stores


def get_store(key: str, config_dir: Path = CONFIG_DIR) -> Store:
    for store in load_stores(config_dir):
        if store.key == key:
            return store
    raise KeyError(f"store {key!r} is not in config/stores.yaml")


SELLER_STRATEGIES = ("first", "cheapest")


def _optional_str(value) -> str | None:
    return None if value is None else str(value)


def _valid_timezone(value, store_key: str) -> str:
    try:
        ZoneInfo(str(value))
    except (ZoneInfoNotFoundError, ValueError) as error:
        raise ValueError(f"store {store_key!r}: unknown timezone {value!r}") from error
    return str(value)


def _valid_seller(value, store_key: str) -> str:
    if value not in SELLER_STRATEGIES:
        raise ValueError(f"store {store_key!r}: seller must be one of {SELLER_STRATEGIES}, got {value!r}")
    return str(value)


def _as_date(value) -> dt.date:
    if isinstance(value, dt.date):
        return value
    return dt.date.fromisoformat(str(value))


def load_events(config_dir: Path = CONFIG_DIR) -> list[Event]:
    raw = _read_yaml("events.yaml", config_dir)
    return [
        Event(
            name=str(entry["name"]),
            start=_as_date(entry["start"]),
            end=_as_date(entry["end"]),
            countries=tuple(str(country) for country in entry.get("countries") or ()),
        )
        for entry in raw.get("events", [])
    ]


def load_analysis(config_dir: Path = CONFIG_DIR) -> AnalysisConfig:
    raw = _read_yaml("analysis.yaml", config_dir)
    return AnalysisConfig(
        median_window_days=int(raw.get("median_window_days", 90)),
        median_exclude_last_days=int(raw.get("median_exclude_last_days", 7)),
        list_price_recent_days=int(raw.get("list_price_recent_days", 30)),
        list_price_reference_days=int(raw.get("list_price_reference_days", 90)),
        day_timezone=str(raw.get("day_timezone", "America/Managua")),
    )
