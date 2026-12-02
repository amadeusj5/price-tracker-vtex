import postgres from 'postgres';
import type { Env } from './env';

export type Sql = postgres.Sql;

// One client per request, as in worker/src/db.ts: Hyperdrive owns the real pool.
export function connect(env: Env): Sql {
  return postgres(env.HYPERDRIVE.connectionString, {
    max: 5,
    fetch_types: false,
    prepare: true,
  });
}
