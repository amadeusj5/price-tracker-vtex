import pytest
from collector.config import load_events, load_stores

FICTIONAL_STORE = """
stores:
  - key: demo_sv
    name: Demo El Salvador
    country: SV
    currency: USD
    timezone: America/El_Salvador
    locale: es-SV
    base_url: https://www.demo.com.sv/
    hosts: [www.demo.com.sv]
    platform: vtex
    variants: true
    seller: cheapest
    sales_channel: 2
    active: true
"""


def write(tmp_path, name, text):
    (tmp_path / name).write_text(text, encoding="utf-8")
    return tmp_path


def test_reads_the_per_store_settings_of_any_vtex_store(tmp_path):
    [store] = load_stores(write(tmp_path, "stores.yaml", FICTIONAL_STORE))

    assert store.timezone == "America/El_Salvador"
    assert store.locale == "es-SV"
    assert store.seller == "cheapest"
    assert store.sales_channel == "2"
    assert store.base_url == "https://www.demo.com.sv"


def test_rejects_an_unknown_timezone(tmp_path):
    config = write(tmp_path, "stores.yaml", FICTIONAL_STORE.replace("America/El_Salvador", "America/Atlantis"))

    with pytest.raises(ValueError, match="unknown timezone"):
        load_stores(config)


def test_rejects_an_unknown_seller_strategy(tmp_path):
    config = write(tmp_path, "stores.yaml", FICTIONAL_STORE.replace("seller: cheapest", "seller: random"))

    with pytest.raises(ValueError, match="seller must be one of"):
        load_stores(config)


def test_events_apply_to_their_countries_or_to_every_store_when_none_are_listed(tmp_path):
    config = write(
        tmp_path,
        "events.yaml",
        """
events:
  - name: Día de la Madre NI
    start: 2027-05-30
    end: 2027-05-30
    countries: [NI]
  - name: Navidad
    start: 2027-12-24
    end: 2027-12-25
""",
    )
    madre, navidad = load_events(config)

    assert madre.applies_to("NI") and not madre.applies_to("SV")
    assert navidad.applies_to("NI") and navidad.applies_to("SV")


def test_the_repository_config_loads():
    assert {store.key for store in load_stores()} == {"sinsa_ni", "siman_ni", "walmart_ni", "launion_ni"}
    assert all(store.timezone == "America/Managua" for store in load_stores())
