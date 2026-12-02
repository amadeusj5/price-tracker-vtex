// Runs in Node: loads the production schema and test/sql/seed.sql into a disposable Postgres.
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';

const MIGRATIONS_DIR = fileURLToPath(new URL('../../db/migrations/', import.meta.url));
const SEED_FILE = fileURLToPath(new URL('./sql/seed.sql', import.meta.url));
const READ_ONLY_ROLE = 'admin_ro_test';

/**
 * Superuser URL of a disposable Postgres (docs/admin.md). The tests drop its public schema, so it is
 * never a Neon URL.
 */
export function adminTestUrl(): string {
  const url = process.env.ADMIN_TEST_PG_ADMIN_URL;
  if (!url) throw new Error('Set ADMIN_TEST_PG_ADMIN_URL to a disposable Postgres (see docs/admin.md).');
  return url;
}

/** Recreates the schema with the seed and returns a client logged in as a SELECT-only role, like Hyperdrive's worker_ro. */
export async function prepareReadOnlyDatabase(): Promise<postgres.Sql> {
  const adminUrl = adminTestUrl();
  const admin = postgres(adminUrl, { max: 1, onnotice: () => {} });
  const password = randomUUID().replaceAll('-', '');
  try {
    await admin.unsafe('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
    const migrations = readdirSync(MIGRATIONS_DIR).filter((file) => file.endsWith('.sql')).sort();
    for (const file of migrations) await admin.unsafe(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    await admin.unsafe(readFileSync(SEED_FILE, 'utf8'));
    await admin.unsafe(`
      DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${READ_ONLY_ROLE}') THEN
          CREATE ROLE ${READ_ONLY_ROLE} LOGIN;
        END IF;
      END $$;
      ALTER ROLE ${READ_ONLY_ROLE} LOGIN PASSWORD '${password}';
      GRANT USAGE ON SCHEMA public TO ${READ_ONLY_ROLE};
      GRANT SELECT ON ALL TABLES IN SCHEMA public TO ${READ_ONLY_ROLE};
    `);
  } finally {
    await admin.end();
  }
  const readOnlyUrl = new URL(adminUrl);
  readOnlyUrl.username = READ_ONLY_ROLE;
  readOnlyUrl.password = password;
  return postgres(readOnlyUrl.toString(), { max: 2, fetch_types: false });
}
