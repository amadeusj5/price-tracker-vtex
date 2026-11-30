import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';
import { prepareTestDatabase } from './test/db-setup.ts';

// Superuser URL of a disposable local Postgres (see README.md). Never a Neon URL.
const adminUrl = process.env.WORKER_TEST_PG_ADMIN_URL;
if (!adminUrl) {
  throw new Error('Set WORKER_TEST_PG_ADMIN_URL to a disposable Postgres (see worker/README.md).');
}

let readOnlyUrl: Promise<string> | undefined;

export default defineConfig({
  plugins: [
    cloudflareTest(async () => {
      readOnlyUrl ??= prepareTestDatabase(adminUrl);
      // How wrangler's local mode points the HYPERDRIVE binding at a plain Postgres.
      process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE = await readOnlyUrl;
      return { wrangler: { configPath: './wrangler.toml' } };
    }),
  ],
});
