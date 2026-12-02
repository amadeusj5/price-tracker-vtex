import type { Env } from './env';

// Cloudflare Cron Triggers start the collector on time: GitHub's own schedule fires hours late or not at all on the free plan.
// Keep these in step with [triggers] crons in wrangler.toml.
export const REGULAR_CRON = '7 */6 * * *';
export const EVENT_CRON = '7 2,4,8,10,14,16,20,22 * * *';
// TEMPORARY end-to-end check of the triggers: runs like an event slot (gate only outside events). Remove after the test.
export const TEST_CRON = '*/5 * * * *';

export interface DispatchRequest {
  url: string;
  init: RequestInit;
}

/** The GitHub API call that runs collect.yml; event slots only collect stores inside an event window. */
export function collectDispatch(env: Env, cron: string): DispatchRequest {
  const inputs = cron === EVENT_CRON || cron === TEST_CRON ? { event_only: 'true' } : {};
  return {
    url: `https://api.github.com/repos/${env.GITHUB_REPO}/actions/workflows/${env.COLLECT_WORKFLOW}/dispatches`,
    init: {
      method: 'POST',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${env.GITHUB_DISPATCH_TOKEN}`,
        'Content-Type': 'application/json',
        'User-Agent': 'price-tracker-vtex-worker',
        'X-GitHub-Api-Version': '2022-11-28',
      },
      body: JSON.stringify({ ref: 'main', inputs }),
    },
  };
}

export async function runScheduledCollect(env: Env, cron: string, fetcher: typeof fetch = fetch): Promise<void> {
  if (cron !== REGULAR_CRON && cron !== EVENT_CRON && cron !== TEST_CRON) throw new Error(`unknown cron "${cron}"`);
  if (!env.GITHUB_DISPATCH_TOKEN || !env.GITHUB_REPO || !env.COLLECT_WORKFLOW) {
    throw new Error('GITHUB_DISPATCH_TOKEN, GITHUB_REPO and COLLECT_WORKFLOW must be set');
  }
  const { url, init } = collectDispatch(env, cron);
  const response = await fetcher(url, init);
  // GitHub answers 204 when the run is queued; anything else means it did not start.
  if (response.status !== 204) {
    throw new Error(`collect dispatch failed: ${response.status} ${(await response.text()).slice(0, 300)}`);
  }
}
