-- Per-store calendar and formatting, synced from config/stores.yaml (docs/base-de-datos.md).
ALTER TABLE stores ADD COLUMN IF NOT EXISTS timezone TEXT NOT NULL DEFAULT 'UTC';
ALTER TABLE stores ADD COLUMN IF NOT EXISTS locale   TEXT NOT NULL DEFAULT 'es';

UPDATE stores SET timezone = 'America/Managua', locale = 'es-NI' WHERE key IN ('sinsa_ni', 'siman_ni');
