// Runs in Node (from vitest.config.ts), before the Workers runtime starts.
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';

const MIGRATIONS_DIR = fileURLToPath(new URL('../../db/migrations/', import.meta.url));
const SEED_FILE = fileURLToPath(new URL('./sql/seed.sql', import.meta.url));
export const READ_ONLY_ROLE = 'worker_ro_test';

/** The tests run against the same schema as production: every migration, in order. */
export function migrationsSql(): string {
  return readdirSync(MIGRATIONS_DIR)
    .filter((file) => file.endsWith('.sql'))
    .sort()
    .map((file) => readFileSync(join(MIGRATIONS_DIR, file), 'utf8'))
    .join('\n');
}

/**
 * Recreates the public schema, loads the seed and (re)creates a SELECT-only login role with a
 * throwaway password. Returns the connection string the Worker's Hyperdrive binding should use.
 */
export async function prepareTestDatabase(adminUrl: string): Promise<string> {
  const admin = postgres(adminUrl, { max: 1, onnotice: () => {} });
  const password = randomUUID().replaceAll('-', '');
  try {
    await admin.unsafe('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
    await admin.unsafe(migrationsSql());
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
  return readOnlyUrl.toString();
}
