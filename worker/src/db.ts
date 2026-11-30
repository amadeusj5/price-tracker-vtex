import postgres from 'postgres';
import type { Env } from './env';

export type Sql = postgres.Sql;

/**
 * One client per request, as in Cloudflare's Hyperdrive + postgres.js guide: Hyperdrive owns the
 * real pool. No sql.end(): the runtime closes the socket when the request ends.
 */
export function connect(env: Env): Sql {
  return postgres(env.HYPERDRIVE.connectionString, {
    // Workers cap concurrent outbound connections per request.
    max: 5,
    // Skips the type-introspection round trip on every new connection.
    fetch_types: false,
    prepare: true,
  });
}
