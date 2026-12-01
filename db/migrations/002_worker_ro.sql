-- Read-only role for the Cloudflare Worker (docs/api.md), used by Hyperdrive.
-- The password is never stored in the repo: set it in Neon (console or ALTER ROLE ... PASSWORD).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'worker_ro') THEN
    CREATE ROLE worker_ro LOGIN;
  END IF;
END
$$;

GRANT USAGE ON SCHEMA public TO worker_ro;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO worker_ro;
-- Tables created later by the migration role become readable too.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO worker_ro;

ALTER ROLE worker_ro SET default_transaction_read_only = on;
