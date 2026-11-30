// Runs in Node (from vitest.config.ts), before the Workers runtime starts.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';

const CONTRACT_DOC = fileURLToPath(new URL('../../docs/00-contexto-y-contratos.md', import.meta.url));
const SEED_FILE = fileURLToPath(new URL('./sql/seed.sql', import.meta.url));
export const READ_ONLY_ROLE = 'worker_ro_test';

/** The schema is taken verbatim from the ```sql block of 00 §8, so tests always run against the contract. */
export function contractSchemaSql(): string {
  const doc = readFileSync(CONTRACT_DOC, 'utf8');
  const sectionStart = doc.indexOf('\n## 8.');
  const sectionEnd = doc.indexOf('\n## 9.', sectionStart);
  if (sectionStart === -1 || sectionEnd === -1) {
    throw new Error('Section 8 not found in docs/00-contexto-y-contratos.md');
  }
  const section = doc.slice(sectionStart, sectionEnd);
  const block = /```sql\n([\s\S]*?)```/.exec(section);
  if (block === null) {
    throw new Error('No ```sql block in 00 §8');
  }
  return block[1];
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
    await admin.unsafe(contractSchemaSql());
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
