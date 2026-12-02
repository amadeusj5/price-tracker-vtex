import { describe, expect, it } from 'vitest';
import type { Env } from '../src/env';
import { EVENT_CRON, REGULAR_CRON, collectDispatch, runScheduledCollect } from '../src/schedule';

const env = {
  GITHUB_REPO: 'owner/repo',
  COLLECT_WORKFLOW: 'collect.yml',
  GITHUB_DISPATCH_TOKEN: 'token',
} as unknown as Env;

function fetchReturning(status: number, calls: Array<[string, RequestInit]> = []): typeof fetch {
  return (async (url: string, init: RequestInit) => {
    calls.push([url, init]);
    return new Response(status === 204 ? null : 'nope', { status });
  }) as unknown as typeof fetch;
}

describe('collectDispatch', () => {
  it('runs collect.yml on main with the token, and only event stores on the event slots', () => {
    const regular = collectDispatch(env, REGULAR_CRON);
    expect(regular.url).toBe('https://api.github.com/repos/owner/repo/actions/workflows/collect.yml/dispatches');
    expect(regular.init.method).toBe('POST');
    expect((regular.init.headers as Record<string, string>).Authorization).toBe('Bearer token');
    expect(JSON.parse(regular.init.body as string)).toEqual({ ref: 'main', inputs: {} });

    const event = collectDispatch(env, EVENT_CRON);
    expect(JSON.parse(event.init.body as string)).toEqual({ ref: 'main', inputs: { event_only: 'true' } });
  });
});

describe('runScheduledCollect', () => {
  it('dispatches once and accepts GitHub\'s 204', async () => {
    const calls: Array<[string, RequestInit]> = [];
    await runScheduledCollect(env, REGULAR_CRON, fetchReturning(204, calls));
    expect(calls).toHaveLength(1);
  });

  it('fails loudly when GitHub does not queue the run', async () => {
    await expect(runScheduledCollect(env, REGULAR_CRON, fetchReturning(401))).rejects.toThrow(/collect dispatch failed: 401/);
  });

  it('refuses an unknown cron and a missing token without calling GitHub', async () => {
    const calls: Array<[string, RequestInit]> = [];
    await expect(runScheduledCollect(env, '0 0 * * *', fetchReturning(204, calls))).rejects.toThrow(/unknown cron/);
    await expect(runScheduledCollect({ ...env, GITHUB_DISPATCH_TOKEN: undefined } as Env, REGULAR_CRON, fetchReturning(204, calls))).rejects.toThrow(/must be set/);
    expect(calls).toHaveLength(0);
  });
});
