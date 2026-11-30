import copy
import json
import os
from pathlib import Path

import psycopg
import pytest

from collector import db

FIXTURES = Path(__file__).parent / "fixtures" / "vtex"


def load_fixture(name: str):
    with open(FIXTURES / name, encoding="utf-8") as handle:
        return json.load(handle)


@pytest.fixture
def sinsa_products():
    return copy.deepcopy(load_fixture("sinsa_search.json"))


@pytest.fixture
def siman_products():
    return copy.deepcopy(load_fixture("siman_search.json"))


@pytest.fixture
def siman_tree():
    return copy.deepcopy(load_fixture("siman_tree_subset.json"))


@pytest.fixture
def database_url():
    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("TEST_DATABASE_URL is not set (a disposable Postgres database)")
    return url


@pytest.fixture
def conn(database_url):
    """Fresh schema per test: drops and recreates public, then applies every migration."""
    with psycopg.connect(database_url, autocommit=True) as admin:
        admin.execute("DROP SCHEMA public CASCADE")
        admin.execute("CREATE SCHEMA public")
    connection = db.connect(database_url)
    db.migrate(connection)
    yield connection
    connection.close()
