"""Raw NDJSON.gz of every run, uploaded as a GitHub Actions artifact (doc 01 §1.5)."""

from __future__ import annotations

import gzip
import json
from pathlib import Path


class RawArchive:
    def __init__(self, path: Path, store_key: str) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        self.path = path
        self.store_key = store_key
        self.lines_written = 0
        self._handle = gzip.open(path, "wt", encoding="utf-8")

    def write(self, leaf_path: str, fetched_at: str, product: dict) -> None:
        record = {"store": self.store_key, "leaf": leaf_path, "fetched_at": fetched_at, "product": product}
        self._handle.write(json.dumps(record, ensure_ascii=False, separators=(",", ":")))
        self._handle.write("\n")
        self.lines_written += 1

    def close(self) -> None:
        self._handle.close()

    def __enter__(self) -> RawArchive:
        return self

    def __exit__(self, *exc) -> None:
        self.close()


def archive_path(out_dir: Path, store_key: str) -> Path:
    return out_dir / f"raw-{store_key}.ndjson.gz"
