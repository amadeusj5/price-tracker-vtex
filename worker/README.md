# Worker: read-only API

Cloudflare Worker that serves `GET /v1/history` and `GET /v1/health` exactly as in
[`docs/00-contexto-y-contratos.md` §10](../docs/00-contexto-y-contratos.md). It reads Neon through
Hyperdrive with a SELECT-only role and caches answers with the Cache API. Handoff details:
[`docs/02-worker-api.md`](../docs/02-worker-api.md).

| File | Role |
|---|---|
| `src/index.ts` | Router: methods, routes, error → JSON |
| `src/resolve.ts` | Query params and product URL → store, slug, SKU; cache key |
| `src/queries.ts` | The SQL (at most 3 queries per request) |
| `src/history.ts` | Builds the §10 response |
| `src/handlers.ts` | Cache API + database per endpoint |
| `src/{stores,events}.generated.ts` | Generated from `config/*.yaml` by `npm run gen:config` (not versioned) |
| `test/history.schema.json` | JSON Schema of the §10 200 response |
| `test/sql/seed.sql` | Minimal seed that reproduces `fixtures/history/*.json` |

## Tests

The tests run inside the Workers runtime (`@cloudflare/vitest-plugin`) against a **disposable** local
Postgres. Before each run they recreate the `public` schema from the ```sql block of 00 §8, load
`test/sql/seed.sql` and connect through the `HYPERDRIVE` binding as `worker_ro_test`, a SELECT-only role
with a random password.

```sh
# once: a throwaway Postgres in Docker (never point this at Neon: the tests drop the schema)
docker run -d --name ptni-worker-dev-pg -e POSTGRES_PASSWORD=dev -e POSTGRES_DB=ptni_dev \
  -p 127.0.0.1:54329:5432 postgres:17-alpine

# from the repo root
npm install
WORKER_TEST_PG_ADMIN_URL=postgres://postgres:dev@127.0.0.1:54329/ptni_dev npm test -w worker
```

`npm test` runs `npm run gen:config` first. Tests need Node 20+; `wrangler dev` and `wrangler deploy`
need Node 22.12+.

## Local server

```sh
export CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE=postgres://<user>:<password>@127.0.0.1:54329/ptni_dev
npm run dev -w worker   # http://localhost:8787/v1/health
```

## One-time setup (a human, with the Cloudflare account)

1. In Neon, set the password of the `worker_ro` role (created by `db/migrations/002_worker_ro.sql`).
2. Create the Hyperdrive config with that role's connection string. Use the direct (non-pooled) Neon
   host, with `sslmode=require`:
   ```sh
   npx wrangler hyperdrive create price-tracker-ni \
     --connection-string="postgres://worker_ro:<password>@<neon-host>/<db>?sslmode=require"
   ```
   The command prints the Hyperdrive id. Don't commit it: `wrangler.toml` keeps
   `HYPERDRIVE_ID_PLACEHOLDER` and the deploy workflow swaps it in.
3. Add these GitHub Actions secrets:
   - `CLOUDFLARE_API_TOKEN`: an API token with the "Edit Cloudflare Workers" template.
   - `CLOUDFLARE_ACCOUNT_ID`
   - `HYPERDRIVE_ID`: the id from step 2.
4. Push to `main` (or run the `deploy-worker` workflow by hand). The URL is
   `https://api.<subdomain>.workers.dev` (today `https://api.price-tracker-ni.workers.dev`); agents 03 and 04 receive it as `API_BASE_URL`.

## Deploy

`.github/workflows/deploy-worker.yml` runs on pushes to `main` that touch `worker/**`, `config/**` or
the shared contract. It runs `npm ci`, `npm run gen:config`, the type-check and the tests against a
service-container Postgres, then `wrangler deploy`.
