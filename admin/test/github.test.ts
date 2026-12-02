import { describe, expect, it } from 'vitest';
import { collectRuns } from '../src/github';

const config = { repo: 'owner/repo', workflow: 'collect.yml', token: 'secret-token' };

function run(overrides: Record<string, unknown>) {
  return {
    id: 1, run_number: 10, status: 'completed', conclusion: 'success', event: 'workflow_dispatch',
    created_at: '2026-12-02T12:07:03Z', updated_at: '2026-12-02T12:12:00Z', html_url: 'https://github.com/owner/repo/actions/runs/1',
    ...overrides,
  };
}

function fakeGithub(runs: unknown[], seen: { url?: string; auth?: string } = {}, status = 200): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    seen.url = String(input);
    seen.auth = new Headers(init?.headers).get('Authorization') ?? undefined;
    return new Response(JSON.stringify({ total_count: 42, workflow_runs: runs }), { status });
  }) as typeof fetch;
}

describe('collectRuns', () => {
  it('asks GitHub for one page of the workflow runs with the token', async () => {
    const seen: { url?: string; auth?: string } = {};
    const page = await collectRuns(config, 3, 10, fakeGithub([], seen));
    expect(seen.url).toBe('https://api.github.com/repos/owner/repo/actions/workflows/collect.yml/runs?per_page=10&page=3');
    expect(seen.auth).toBe('Bearer secret-token');
    expect(page).toMatchObject({ configured: true, page: 3, pageSize: 10, total: 42 });
  });

  it('maps status and conclusion to one state', async () => {
    const runs = [
      run({ status: 'queued', conclusion: null }),
      run({ status: 'in_progress', conclusion: null }),
      run({ conclusion: 'success' }),
      run({ conclusion: 'failure' }),
      run({ conclusion: 'timed_out' }),
      run({ conclusion: 'cancelled' }),
      run({ conclusion: 'skipped' }),
    ];
    const page = await collectRuns(config, 1, 10, fakeGithub(runs));
    expect(page.runs.map((item) => item.state)).toEqual(['queued', 'in_progress', 'success', 'failure', 'failure', 'cancelled', 'other']);
  });

  it('tells the Worker cron dispatches (:07 UTC) from runs started by hand', async () => {
    const page = await collectRuns(config, 1, 10, fakeGithub([
      run({ created_at: '2026-12-02T18:07:01Z' }),
      run({ created_at: '2026-12-02T15:42:10Z' }),
      run({ event: 'push' }),
    ]));
    expect(page.runs.map((item) => item.trigger)).toEqual(['dispatch', 'manual', 'other']);
  });

  it('fails when GitHub does not answer 200', async () => {
    await expect(collectRuns(config, 1, 10, fakeGithub([], {}, 401))).rejects.toThrow('401');
  });
});
