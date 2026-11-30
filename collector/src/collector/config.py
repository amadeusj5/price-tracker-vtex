from __future__ import annotations

import datetime as dt
import os
from dataclasses import dataclass
from pathlib import Path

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


@dataclass(frozen=True)
class Event:
    name: str
    start: dt.date
    end: dt.date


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
                sales_channel=entry.get("sales_channel"),
                active=bool(entry.get("active", True)),
            )
        )
    return stores


def get_store(key: str, config_dir: Path = CONFIG_DIR) -> Store:
    for store in load_stores(config_dir):
        if store.key == key:
            return store
    raise KeyError(f"store {key!r} is not in config/stores.yaml")


def _as_date(value) -> dt.date:
    if isinstance(value, dt.date):
        return value
    return dt.date.fromisoformat(str(value))


def load_events(config_dir: Path = CONFIG_DIR) -> list[Event]:
    raw = _read_yaml("events.yaml", config_dir)
    return [
        Event(name=str(entry["name"]), start=_as_date(entry["start"]), end=_as_date(entry["end"]))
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
