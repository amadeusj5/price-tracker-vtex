-- Minimal seed that reproduces the cases in fixtures/history/*.json.
-- Applied by test/db-setup.ts after db/migrations/*.sql, which already insert the stores.

-- SINSA ran every 6 h from 2026-08-01 12:00 to 2026-11-30 18:00 UTC, except:
--   2026-10-12 00:00 → 2026-10-14 06:00 (54 h without a success: a gap),
--   2026-11-20 00:00 → 2026-11-21 12:00 (exactly 36 h: NOT a gap, the rule is "more than 36 h").
INSERT INTO collector_runs (store_key, started_at, finished_at, status)
SELECT 'sinsa_ni', t - interval '15 minutes', t, 'success'
FROM generate_series(timestamptz '2026-08-01 12:00Z', timestamptz '2026-11-30 18:00Z', interval '6 hours') AS t
WHERE NOT (t > timestamptz '2026-10-12 00:00Z' AND t < timestamptz '2026-10-14 06:00Z')
  AND NOT (t > timestamptz '2026-11-20 00:00Z' AND t < timestamptz '2026-11-21 12:00Z');

-- Runs that are not 'success' never close a gap.
INSERT INTO collector_runs (store_key, started_at, finished_at, status) VALUES
  ('sinsa_ni', '2026-10-13 00:00Z', '2026-10-13 00:20Z', 'failed'),
  ('sinsa_ni', '2026-10-13 06:00Z', '2026-10-13 06:20Z', 'partial'),
  ('sinsa_ni', '2026-12-01 00:00Z', NULL, 'running');

INSERT INTO collector_runs (store_key, started_at, finished_at, status)
SELECT 'siman_ni', t - interval '15 minutes', t, 'success'
FROM generate_series(timestamptz '2026-09-01 12:00Z', timestamptz '2026-11-30 18:00Z', interval '6 hours') AS t;

-- Both stores keep succeeding every 6 h up to the moment the tests run, so no gap is still open.
INSERT INTO collector_runs (store_key, started_at, finished_at, status)
SELECT store_key, t - interval '15 minutes', t, 'success'
FROM (VALUES ('sinsa_ni'), ('siman_ni')) AS stores(store_key),
     generate_series(timestamptz '2026-12-01 00:00Z', now(), interval '6 hours') AS t;

INSERT INTO products (id, store_key, product_id, link_text, name, brand, category_path, first_seen_at, last_seen_at) VALUES
  (1, 'sinsa_ni', '100397771', 'cemento-gris-canal-425kgs-100397771', 'CEMENTO GRIS CANAL 42.5KGS', 'Cemex',
     '/Construcción/Cementos y repellos/Cemento Tipo Portlan/', '2026-08-01 12:00Z', '2026-11-30 18:00Z'),
  (2, 'sinsa_ni', '100512345', 'pintura-latex-blanco-1-galon-100512345', 'PINTURA LATEX BLANCO 1 GALON', NULL,
     '/Pinturas/', '2026-11-30 12:00Z', '2026-11-30 12:00Z'),
  (3, 'sinsa_ni', '100288810', 'piso-ceramico-45x45-beige-100288810', 'PISO CERAMICO 45X45 BEIGE', 'Interceramic',
     '/Pisos y paredes/Cerámica/', '2026-10-01 12:00Z', '2026-11-30 18:00Z'),
  (4, 'siman_ni', '2003942', 'frag-happy-w-100ml-421786', 'Clinique Happy Perfume Spray', 'Clinique',
     '/Belleza/Fragancias/', '2026-09-01 12:00Z', '2026-11-30 18:00Z'),
  -- Product seen once but without any price event: answered as not tracked.
  (5, 'sinsa_ni', '100000001', 'producto-sin-eventos-100000001', 'PRODUCTO SIN EVENTOS', NULL,
     '/Varios/', '2026-11-30 18:00Z', '2026-11-30 18:00Z');

INSERT INTO skus (id, product_fk, store_key, sku_id, name, position, current_price, current_list_price, current_available,
                  first_seen_at, last_seen_at, last_checked_at, active) VALUES
  (11, 1, 'sinsa_ni', '100397771', 'CEMENTO GRIS CANAL 42.5KGS', 0, 522.57, 522.57, TRUE,
      '2026-08-01 12:00Z', '2026-11-30 18:00Z', '2026-11-30 18:00Z', TRUE),
  (12, 2, 'sinsa_ni', '100512345', 'PINTURA LATEX BLANCO 1 GALON', 0, 899.00, 899.00, TRUE,
      '2026-11-30 12:00Z', '2026-11-30 12:00Z', '2026-11-30 12:00Z', TRUE),
  (13, 3, 'sinsa_ni', '100288810', 'PISO CERAMICO 45X45 BEIGE', 0, 312.00, 345.00, TRUE,
      '2026-10-01 12:00Z', '2026-11-30 18:00Z', '2026-11-30 18:00Z', TRUE),
  (41, 4, 'siman_ni', '2003940', 'Clinique Happy Perfume Spray 100ml', 0, 3360.00, 4800.00, TRUE,
      '2026-11-18 12:00Z', '2026-11-30 18:00Z', '2026-11-30 18:00Z', TRUE),
  (42, 4, 'siman_ni', '2003926', 'Clinique Happy Perfume Spray 50ml', 1, 2572.50, 3675.00, TRUE,
      '2026-09-01 12:00Z', '2026-11-30 18:00Z', '2026-11-30 18:00Z', TRUE),
  -- Discontinued variant: not listed in "variants", but still answerable when asked for by SKU.
  (43, 4, 'siman_ni', '2003999', 'Clinique Happy Perfume Spray 30ml', 2, 1900.00, 1900.00, FALSE,
      '2026-09-01 12:00Z', '2026-10-01 12:00Z', '2026-10-01 12:00Z', FALSE),
  (51, 5, 'sinsa_ni', '100000001', 'PRODUCTO SIN EVENTOS', 0, NULL, NULL, NULL,
      '2026-11-30 18:00Z', '2026-11-30 18:00Z', '2026-11-30 18:00Z', TRUE);

UPDATE skus SET image_urls = ARRAY['https://b2csinsa.vteximg.com.br/arquivos/ids/1031134/100397771-1.jpg?v=639311585662530000','https://b2csinsa.vteximg.com.br/arquivos/ids/1031136/100397771-2.jpg?v=639311585663170000','https://b2csinsa.vteximg.com.br/arquivos/ids/1031135/100397771-3.jpg?v=639311585662530000'] WHERE id = 11;

INSERT INTO price_events (sku_fk, observed_at, price, list_price, available, run_id) VALUES
  -- fixtures/history/sinsa-no-variants.json
  (11, '2026-08-01 12:00Z', 540.00, 540.00, TRUE, 1),
  (11, '2026-09-10 06:00Z', 510.00, 540.00, TRUE, 1),
  (11, '2026-09-24 18:00Z', 540.00, 540.00, TRUE, 1),
  (11, '2026-10-20 00:00Z', 560.00, 560.00, TRUE, 1),
  (11, '2026-11-05 12:00Z', 540.00, 540.00, TRUE, 1),
  (11, '2026-11-27 06:00Z', 522.57, 522.57, TRUE, 1),
  -- fixtures/history/stats-null.json
  (12, '2026-11-30 12:00Z', 899.00, 899.00, TRUE, 1),
  -- fixtures/history/with-gaps.json
  (13, '2026-10-01 12:00Z', 345.00, 345.00, TRUE, 1),
  (13, '2026-10-14 06:00Z', 330.00, 345.00, TRUE, 1),
  (13, '2026-11-02 00:00Z', 345.00, 345.00, FALSE, 1),
  (13, '2026-11-08 18:00Z', 345.00, 345.00, TRUE, 1),
  (13, '2026-11-21 12:00Z', 312.00, 345.00, TRUE, 1),
  -- fixtures/history/short-history.json
  (41, '2026-11-18 12:00Z', 4800.00, 4800.00, TRUE, 1),
  (41, '2026-11-27 06:00Z', 3360.00, 4800.00, TRUE, 1),
  -- fixtures/history/siman-2-variants.json
  (42, '2026-09-01 12:00Z', 2940.00, 2940.00, TRUE, 1),
  (42, '2026-11-10 06:00Z', 3675.00, 3675.00, TRUE, 1),
  (42, '2026-11-27 06:00Z', 2572.50, 3675.00, TRUE, 1),
  (43, '2026-09-01 12:00Z', 1900.00, 1900.00, TRUE, 1);

INSERT INTO price_stats (sku_fk, computed_at, history_days, median_price_90d, pct_vs_median_90d, min_price_all,
                         max_price_all, min_price_90d, pct_vs_min_all, list_price_change_30d) VALUES
  (11, '2026-11-30 18:05Z', 121, 540.00, -0.0323, 510.00, 560.00, 510.00, 0.0246, 0.0),
  (13, '2026-11-30 18:05Z', 60, 345.00, -0.0957, 312.00, 345.00, 312.00, 0, 0.0),
  (41, '2026-11-30 18:05Z', 12, 4800.00, -0.3000, 3360.00, 4800.00, 3360.00, 0, NULL),
  (42, '2026-11-30 18:05Z', 90, 2940.00, -0.1250, 2572.50, 3675.00, 2572.50, 0, 0.2500);
