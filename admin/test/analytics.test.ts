import { describe, expect, it } from 'vitest';
import { searchStats, visitStats } from '../src/analytics';

const config = { accountId: 'acc123', token: 'cf-token' };

interface Call { url: string; body: string; auth: string | null }

function fakeCloudflare(answer: (call: Call) => { status?: number; body: unknown }, calls: Call[] = []): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const call = { url: String(input), body: String(init?.body ?? ''), auth: new Headers(init?.headers).get('Authorization') };
    calls.push(call);
    const { status = 200, body } = answer(call);
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
  }) as typeof fetch;
}

describe('searchStats', () => {
  const answer = (call: Call) => {
    if (call.body.includes('GROUP BY day, source')) {
      return { body: { data: [{ day: '2026-12-01 00:00:00', source: 'landing', searches: '12' }, { day: '2026-12-01 00:00:00', source: 'extension', searches: 3 }] } };
    }
    if (call.body.includes('GROUP BY outcome')) return { body: { data: [{ outcome: 'found', searches: '9' }, { outcome: 'not_tracked', searches: '6' }] } };
    return { body: { data: [{ store: 'sinsa_ni', product: '100397771', searches: '7' }] } };
  };

  it('queries the search dataset of the account with the token, as JSON', async () => {
    const calls: Call[] = [];
    await searchStats(config, 30, 6, fakeCloudflare(answer, calls));
    expect(calls).toHaveLength(3);
    for (const call of calls) {
      expect(call.url).toBe('https://api.cloudflare.com/client/v4/accounts/acc123/analytics_engine/sql');
      expect(call.auth).toBe('Bearer cf-token');
      expect(call.body).toContain('FROM price_tracker_searches');
      expect(call.body).toContain("INTERVAL '30' DAY");
      expect(call.body).toMatch(/FORMAT JSON$/);
      expect(call.body).toContain('_sample_interval');
    }
  });

  it('narrows every query to the picked store', async () => {
    const calls: Call[] = [];
    await searchStats(config, 30, 6, fakeCloudflare(answer, calls), 'siman_ni');
    expect(calls).toHaveLength(3);
    for (const call of calls) expect(call.body).toContain("AND blob2 = 'siman_ni'");
  });

  it('refuses a store that is not a plain key, before asking Cloudflare', async () => {
    const calls: Call[] = [];
    await expect(searchStats(config, 30, 6, fakeCloudflare(answer, calls), "x' OR 1=1 --")).rejects.toThrow('Not a store key');
    expect(calls).toHaveLength(0);
  });

  it('turns the rows into numbers, days and the top list', async () => {
    const stats = await searchStats(config, 30, 6, fakeCloudflare(answer));
    expect(stats.daily).toEqual([
      { day: '2026-12-01', source: 'landing', searches: 12 },
      { day: '2026-12-01', source: 'extension', searches: 3 },
    ]);
    expect(stats.outcomes).toEqual({ found: 9, not_tracked: 6 });
    expect(stats.top).toEqual([{ storeKey: 'sinsa_ni', product: '100397771', searches: 7, name: null }]);
  });

  it('fails with the status when Cloudflare refuses', async () => {
    await expect(searchStats(config, 30, 6, fakeCloudflare(() => ({ status: 403, body: 'forbidden' })))).rejects.toThrow('403');
  });
});

describe('visitStats', () => {
  const now = new Date('2026-12-02T12:00:00Z');
  const account = {
    daily: [{ count: 40, sum: { visits: 25 }, dimensions: { date: '2026-12-01' } }],
    countries: [{ count: 38, dimensions: { countryName: 'NI' } }],
    referers: [{ count: 20, dimensions: { refererHost: '' } }],
    vitals: [{ quantiles: { largestContentfulPaintP75: 900000, interactionToNextPaintP75: 48000, cumulativeLayoutShiftP75: 0.02 } }],
  };

  it('asks GraphQL for the site of the account over the range', async () => {
    const calls: Call[] = [];
    await visitStats(config, 'site789', 30, now, fakeCloudflare(() => ({ body: { data: { viewer: { accounts: [account] } } } }), calls));
    expect(calls[0].url).toBe('https://api.cloudflare.com/client/v4/graphql');
    expect(calls[0].auth).toBe('Bearer cf-token');
    const { variables } = JSON.parse(calls[0].body);
    expect(variables.accountTag).toBe('acc123');
    expect(variables.filter).toEqual({ siteTag: 'site789', datetime_geq: '2026-11-02T12:00:00.000Z', datetime_leq: '2026-12-02T12:00:00.000Z' });
  });

  it('maps page views, visits, countries, referrers and vitals', async () => {
    const stats = await visitStats(config, 'site789', 30, now, fakeCloudflare(() => ({ body: { data: { viewer: { accounts: [account] } } } })));
    expect(stats).toEqual({
      days: 30,
      daily: [{ day: '2026-12-01', pageViews: 40, visits: 25 }],
      countries: [{ name: 'NI', pageViews: 38 }],
      referers: [{ host: '', pageViews: 20 }],
      vitals: { lcp: 900000, inp: 48000, cls: 0.02 },
    });
  });

  it('fails with the GraphQL error message, even on a 200', async () => {
    const fetcher = fakeCloudflare(() => ({ body: { data: null, errors: [{ message: 'unknown field' }] } }));
    await expect(visitStats(config, 'site789', 30, now, fetcher)).rejects.toThrow('unknown field');
  });
});
