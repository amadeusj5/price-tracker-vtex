-- Schema from docs/00-contexto-y-contratos.md §8 (frozen contract). Do not edit: add a new migration instead.

CREATE TABLE stores (
  key         TEXT PRIMARY KEY,               -- 'sinsa_ni', 'siman_ni'
  name        TEXT NOT NULL,
  country     CHAR(2) NOT NULL,
  currency    CHAR(3) NOT NULL,
  base_url    TEXT NOT NULL,
  active      BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE products (
  id             BIGSERIAL PRIMARY KEY,
  store_key      TEXT NOT NULL REFERENCES stores(key),
  product_id     TEXT NOT NULL,                -- productId de VTEX
  link_text      TEXT NOT NULL,                -- slug de la URL
  name           TEXT NOT NULL,                -- ya limpio (sin '&')
  brand          TEXT,
  category_path  TEXT,                         -- '/Construcción/Cementos y repellos/…/'
  first_seen_at  TIMESTAMPTZ NOT NULL,
  last_seen_at   TIMESTAMPTZ NOT NULL,         -- última corrida donde apareció
  active         BOOLEAN NOT NULL DEFAULT TRUE,
  UNIQUE (store_key, product_id)
);
CREATE UNIQUE INDEX products_store_link_idx ON products (store_key, link_text);

CREATE TABLE skus (
  id                  BIGSERIAL PRIMARY KEY,
  product_fk          BIGINT NOT NULL REFERENCES products(id),
  store_key           TEXT NOT NULL REFERENCES stores(key),
  sku_id              TEXT NOT NULL,           -- itemId canónico
  name                TEXT NOT NULL,           -- ej. "Clinique Happy Perfume Spray 50ml"
  ean                 TEXT,
  position            SMALLINT NOT NULL,       -- índice en items[] (0 = variante por defecto)
  current_price       NUMERIC(12,2),
  current_list_price  NUMERIC(12,2),
  current_available   BOOLEAN,
  first_seen_at       TIMESTAMPTZ NOT NULL,
  last_seen_at        TIMESTAMPTZ NOT NULL,
  last_checked_at     TIMESTAMPTZ NOT NULL,    -- última vez que se recolectó (cambie o no)
  active              BOOLEAN NOT NULL DEFAULT TRUE,
  UNIQUE (store_key, sku_id)
);
CREATE INDEX skus_product_idx ON skus (product_fk, position);

-- Solo se inserta una fila cuando cambia price, list_price o available (o la primera vez que se ve el SKU)
CREATE TABLE price_events (
  sku_fk       BIGINT NOT NULL REFERENCES skus(id),
  observed_at  TIMESTAMPTZ NOT NULL,
  price        NUMERIC(12,2) NOT NULL,
  list_price   NUMERIC(12,2) NOT NULL,
  available    BOOLEAN NOT NULL,
  run_id       BIGINT NOT NULL,
  PRIMARY KEY (sku_fk, observed_at)
);

CREATE TABLE collector_runs (
  id              BIGSERIAL PRIMARY KEY,
  store_key       TEXT NOT NULL REFERENCES stores(key),
  started_at      TIMESTAMPTZ NOT NULL,
  finished_at     TIMESTAMPTZ,
  status          TEXT NOT NULL CHECK (status IN ('running','success','partial','failed')),
  categories_ok   INT NOT NULL DEFAULT 0,
  categories_fail INT NOT NULL DEFAULT 0,
  products_seen   INT NOT NULL DEFAULT 0,
  skus_seen       INT NOT NULL DEFAULT 0,
  events_written  INT NOT NULL DEFAULT 0,
  errors          JSONB NOT NULL DEFAULT '[]'
);
CREATE INDEX collector_runs_store_idx ON collector_runs (store_key, started_at DESC);

-- Solo hechos calculados; sin veredictos ni etiquetas de juicio (decisión: opción B)
CREATE TABLE price_stats (
  sku_fk                 BIGINT PRIMARY KEY REFERENCES skus(id),
  computed_at            TIMESTAMPTZ NOT NULL,
  history_days           INT NOT NULL,
  median_price_90d       NUMERIC(12,2),        -- precio habitual (ver doc 01 §6); NULL si no hay datos
  pct_vs_median_90d      NUMERIC(6,4),         -- (actual - mediana) / mediana; 0.18 = +18 %
  min_price_all          NUMERIC(12,2),
  max_price_all          NUMERIC(12,2),
  min_price_90d          NUMERIC(12,2),
  pct_vs_min_all         NUMERIC(6,4),         -- (actual - mínimo histórico) / mínimo
  list_price_change_30d  NUMERIC(6,4)          -- cambio del precio "antes": máx. últimos 30 d vs. mediana previa
);

-- Seed from config/stores.yaml. The collector also upserts its store row on every run,
-- so a store added to the YAML later needs no new migration.
INSERT INTO stores (key, name, country, currency, base_url, active) VALUES
  ('sinsa_ni', 'SINSA',           'NI', 'NIO', 'https://www.sinsa.com.ni', TRUE),
  ('siman_ni', 'Simán Nicaragua', 'NI', 'NIO', 'https://ni.siman.com',     TRUE)
ON CONFLICT (key) DO NOTHING;
