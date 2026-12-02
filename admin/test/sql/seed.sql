-- Dashboard seed, relative to now() so the 7- and 30-day windows always hold the same rows.
-- Applied by test/db.ts after db/migrations/*.sql, which insert the stores sinsa_ni and siman_ni.

INSERT INTO products (id, store_key, product_id, link_text, name, first_seen_at, last_seen_at, active) VALUES
  (1, 'sinsa_ni', '1', 'cemento-1', 'Cemento', now() - interval '30 days', now(), TRUE),
  (2, 'sinsa_ni', '2', 'pintura-2', 'Pintura', now() - interval '2 days', now(), TRUE),
  -- Discontinued: neither active nor new.
  (3, 'sinsa_ni', '3', 'piso-3', 'Piso', now() - interval '60 days', now() - interval '10 days', FALSE),
  (4, 'siman_ni', '4', 'perfume-4', 'Perfume', now() - interval '45 days', now(), TRUE);

INSERT INTO skus (id, product_fk, store_key, sku_id, name, position, first_seen_at, last_seen_at, last_checked_at, active) VALUES
  (11, 1, 'sinsa_ni', '11', 'Cemento 42.5 kg', 0, now() - interval '30 days', now(), now() - interval '1 hour', TRUE),
  -- Active but not checked for two days: stale.
  (12, 2, 'sinsa_ni', '12', 'Pintura 1 galón', 0, now() - interval '2 days', now(), now() - interval '2 days', TRUE),
  -- Inactive: never stale, however old its last check.
  (13, 3, 'sinsa_ni', '13', 'Piso 45x45', 0, now() - interval '60 days', now() - interval '10 days', now() - interval '10 days', FALSE),
  (41, 4, 'siman_ni', '41', 'Perfume 50 ml', 0, now() - interval '45 days', now(), now() - interval '1 hour', TRUE);

INSERT INTO price_events (sku_fk, observed_at, price, list_price, available, run_id) VALUES
  -- First sighting: not a change.
  (11, now() - interval '20 days', 100.00, 100.00, TRUE, 1),
  -- Drop of 20 %.
  (11, now() - interval '3 days', 80.00, 100.00, TRUE, 2),
  -- Only the list price changed: not a change.
  (11, now() - interval '2 days', 80.00, 120.00, TRUE, 3),
  -- Rise of 12.5 %.
  (11, now() - interval '1 day', 90.00, 120.00, TRUE, 4),
  (12, now() - interval '2 days', 50.00, 50.00, TRUE, 3),
  (41, now() - interval '40 days', 200.00, 200.00, TRUE, 5),
  -- Rise of 50 %, inside 30 days but not 7.
  (41, now() - interval '10 days', 300.00, 300.00, TRUE, 6);

INSERT INTO collector_runs (id, store_key, started_at, finished_at, status, categories_ok, categories_fail, products_seen, skus_seen, events_written, errors) VALUES
  (1, 'siman_ni', now() - interval '9 days', now() - interval '9 days' + interval '20 minutes', 'partial', 10, 2, 300, 400, 12, '[{"category": "a"}]'),
  (2, 'sinsa_ni', now() - interval '2 days', now() - interval '2 days' + interval '5 minutes', 'failed', 0, 5, 0, 0, 0, '[{"category": "a"}, {"category": "b"}]'),
  (3, 'sinsa_ni', now() - interval '1 day', now() - interval '1 day' + interval '10 minutes', 'success', 5, 0, 120, 150, 7, '[]'),
  (4, 'sinsa_ni', now() - interval '2 minutes', NULL, 'running', 1, 0, 10, 12, 0, '[]');
