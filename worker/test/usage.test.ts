import { describe, expect, it } from 'vitest';
import type { Env } from '../src/env';
import { parseHistoryQuery } from '../src/resolve';
import { countSearch, productOf, searchSource } from '../src/usage';

const LANDING = 'https://price-tracker-vtex.netlify.app';

function request(origin?: string): Request {
  return new Request('https://api.test/v1/history', { headers: origin ? { Origin: origin } : {} });
}

function fakeEnv() {
  const points: AnalyticsEngineDataPoint[] = [];
  const env = { LANDING_ORIGIN: LANDING, SEARCHES: { writeDataPoint: (point: AnalyticsEngineDataPoint) => points.push(point) } };
  return { env: env as unknown as Env, points };
}

describe('searchSource', () => {
  it('tells the landing, the extension and anything else apart by Origin', () => {
    expect(searchSource(request(LANDING), LANDING)).toBe('landing');
    expect(searchSource(request('chrome-extension://abcdef'), LANDING)).toBe('extension');
    expect(searchSource(request('https://elsewhere.example'), LANDING)).toBe('other');
    expect(searchSource(request(), LANDING)).toBe('other');
  });
});

describe('productOf', () => {
  const byUrl = (url: string) => productOf(parseHistoryQuery(new URLSearchParams({ url })));

  it('keeps the skuId of a product URL, or else its slug, and drops every other query parameter', () => {
    expect(byUrl('https://ni.siman.com/cafetera-4-en-1-filtro-5tz-103534563/p?skuId=6855044&utm_source=x')).toBe('6855044');
    expect(byUrl('https://www.walmart.com.ni/cereal-corn-flakes-kellogs-370-gr/p?utm_source=x&ref=abc')).toBe('cereal-corn-flakes-kellogs-370-gr');
  });
});

describe('countSearch', () => {
  const query = parseHistoryQuery(new URLSearchParams('store=walmart_ni&sku=8739'));

  it('writes source, store, outcome and query kind, and nothing about the person', () => {
    const { env, points } = fakeEnv();
    countSearch(env, request(LANDING), query, 200);
    countSearch(env, request('chrome-extension://abcdef'), query, 404);
    expect(points).toEqual([
      { blobs: ['landing', 'walmart_ni', 'found', 'sku', '8739'], indexes: ['walmart_ni'] },
      { blobs: ['extension', 'walmart_ni', 'not_tracked', 'sku', '8739'], indexes: ['walmart_ni'] },
    ]);
  });

  it('does nothing without the dataset binding', () => {
    expect(() => countSearch({} as Env, request(LANDING), query, 200)).not.toThrow();
  });
});
