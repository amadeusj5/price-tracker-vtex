import { Validator } from '@cfworker/json-schema';
import { beforeEach, describe, expect, it } from 'vitest';
import shortHistory from '../../fixtures/history/short-history.json';
import simanTwoVariants from '../../fixtures/history/siman-2-variants.json';
import sinsaNoVariants from '../../fixtures/history/sinsa-no-variants.json';
import statsNull from '../../fixtures/history/stats-null.json';
import withGaps from '../../fixtures/history/with-gaps.json';
import notTrackedFixture from '../../fixtures/history/error-not-tracked-yet.json';
import type { HealthResponse, HistoryResponse } from '../src/contract';
import { EVENTS } from '../src/events.generated';
import { toLocalDate } from '../src/format';
import schema from './history.schema.json';
import { withRevision } from '../src/handlers';
import { historyCacheKey, parseHistoryQuery } from '../src/resolve';
import { callApi, historyByUrl } from './helpers';

const validator = new Validator(schema as object, '2020-12', false);

// The seed's only SINSA gap (2026-10-12 → 10-14, 54 h). Gaps are per store, so every SINSA SKU tracked
// before it shows it. The seed's November outage lasts exactly 36 h, which is not a gap.
const SINSA_OCTOBER_GAP = { from: '2026-10-12T00:00:00Z', to: '2026-10-14T06:00:00Z' };

async function getHistory(pathAndQuery: string): Promise<{ response: Response; body: HistoryResponse }> {
  const response = await callApi(pathAndQuery);
  return { response, body: (await response.json()) as HistoryResponse };
}

function expectValidSchema(body: unknown) {
  const result = validator.validate(body);
  expect(result.errors, JSON.stringify(result.errors, null, 2)).toEqual([]);
  expect(result.valid).toBe(true);
}

/** Events depend on config/events.yaml and today's date, so they are checked by rule, not by fixture. */
function expectEventsByRule(body: HistoryResponse) {
  const firstDay = toLocalDate(new Date(body.tracking_since), body.store.timezone);
  const today = toLocalDate(new Date(), body.store.timezone);
  const expected = EVENTS.filter(
    (event) =>
      (event.countries.length === 0 || event.countries.includes(body.store.country)) &&
      event.end >= firstDay &&
      event.start <= today,
  ).map(({ name, start, end }) => ({ name, start, end }));
  expect(body.events).toEqual(expected);
}

function withoutEvents<T extends { events: unknown }>(value: T): Omit<T, 'events'> {
  const { events: _events, ...rest } = value;
  return rest;
}

describe('GET /v1/history against the seeded database', () => {
  it('SINSA URL → SKU 100397771 with no variants (acceptance #1)', async () => {
    const { response, body } = await getHistory(historyByUrl('https://www.sinsa.com.ni/cemento-gris-canal-425kgs-100397771/p'));
    expect(response.status).toBe(200);
    expect(body.sku.sku_id).toBe('100397771');
    expect(body.variants).toEqual([]);
    expect(withoutEvents(body)).toEqual(withoutEvents({ ...sinsaNoVariants, gaps: [SINSA_OCTOBER_GAP] }));
    expectEventsByRule(body);
    expectValidSchema(body);
  });

  it('Simán URL with skuId → that SKU and its 2 active variants (acceptance #2)', async () => {
    const { response, body } = await getHistory(historyByUrl('https://ni.siman.com/frag-happy-w-100ml-421786/p?skuId=2003926'));
    expect(response.status).toBe(200);
    expect(body.sku.sku_id).toBe('2003926');
    expect(body.variants).toHaveLength(2);
    expect(withoutEvents(body)).toEqual(withoutEvents(simanTwoVariants));
    expectEventsByRule(body);
    expectValidSchema(body);
  });

  it('the same Simán URL without skuId → the position 0 SKU 2003940 (acceptance #3)', async () => {
    const { body } = await getHistory(historyByUrl('https://ni.siman.com/frag-happy-w-100ml-421786/p'));
    expect(body.sku.sku_id).toBe('2003940');
    expect(withoutEvents(body)).toEqual(withoutEvents(shortHistory));
    expectValidSchema(body);
  });

  it('a skuId that is not part of the product falls back to position 0', async () => {
    const { body } = await getHistory(historyByUrl('https://ni.siman.com/frag-happy-w-100ml-421786/p?skuId=100397771'));
    expect(body.sku.sku_id).toBe('2003940');
  });

  it('a discontinued variant is answered when asked for, but not listed in variants', async () => {
    const { response, body } = await getHistory('/v1/history?store=siman_ni&sku=2003999');
    expect(response.status).toBe(200);
    expect(body.sku.sku_id).toBe('2003999');
    expect(body.variants.map((variant) => variant.sku_id)).toEqual(['2003940', '2003926']);
  });

  it('store + sku form, with JSON-LD style leading zeros', async () => {
    const { body } = await getHistory('/v1/history?store=sinsa_ni&sku=000100397771');
    expect(body.sku.sku_id).toBe('100397771');
    expect(body.product.url).toBe('https://www.sinsa.com.ni/cemento-gris-canal-425kgs-100397771/p');
  });

  it('stats is null when price_stats has no row; events outside the tracked range are left out', async () => {
    const { body } = await getHistory('/v1/history?store=sinsa_ni&sku=100512345');
    expect(body.stats).toBeNull();
    expect(withoutEvents(body)).toEqual(withoutEvents(statsNull));
    expect(body.events.map((event) => event.name)).not.toContain('Black Friday 2026');
    expect(body.events.map((event) => event.name)).toContain('Cyber Monday 2026');
    expectEventsByRule(body);
    expectValidSchema(body);
  });

  it('gaps: more than 36 h without a successful run is a gap; exactly 36 h is not (acceptance #9)', async () => {
    const { body } = await getHistory(historyByUrl('https://www.sinsa.com.ni/piso-ceramico-45x45-beige-100288810/p'));
    // fixtures/history/with-gaps.json also lists 2026-11-20 00:00 → 11-21 12:00, which is exactly 36 h.
    expect(body.gaps).toEqual([SINSA_OCTOBER_GAP]);
    expect(withoutEvents(body)).toEqual(withoutEvents({ ...withGaps, gaps: [SINSA_OCTOBER_GAP] }));
    expectValidSchema(body);
  });

  it('gaps before the SKU was first seen are left out', async () => {
    const { body } = await getHistory('/v1/history?store=sinsa_ni&sku=100512345');
    expect(body.gaps).toEqual([]);
  });

  it('a slug that does not exist → 404 not_tracked_yet, cacheable by browsers for 1 minute (acceptance #5)', async () => {
    const response = await callApi(historyByUrl('https://www.sinsa.com.ni/no-existe-999/p'));
    expect(response.status).toBe(404);
    expect(response.headers.get('Cache-Control')).toBe('public, max-age=60');
    expect(await response.json()).toEqual(notTrackedFixture);
  });

  it('an unknown SKU and a product without price events are not tracked yet', async () => {
    for (const path of ['/v1/history?store=siman_ni&sku=1', '/v1/history?store=sinsa_ni&sku=100000001']) {
      const response = await callApi(path);
      expect(response.status, path).toBe(404);
      expect(((await response.json()) as { error: { code: string } }).error.code).toBe('not_tracked_yet');
    }
  });

  it('a foreign host → 400 unsupported_store, not cached (acceptance #5)', async () => {
    const response = await callApi(historyByUrl('https://www.amazon.com/dp/B000/p'));
    expect(response.status).toBe(400);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(((await response.json()) as { error: { code: string } }).error.code).toBe('unsupported_store');
  });

  it('200 responses are JSON, public for 1 minute in browsers and open to any origin', async () => {
    const response = await callApi('/v1/history?store=sinsa_ni&sku=100397771');
    expect(response.headers.get('Content-Type')).toBe('application/json; charset=utf-8');
    expect(response.headers.get('Cache-Control')).toBe('public, max-age=60');
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('*');
  });

  it('never returns verdict words', async () => {
    const paths = [
      '/v1/history?store=sinsa_ni&sku=100397771',
      '/v1/history?store=siman_ni&sku=2003926',
      '/v1/history?store=sinsa_ni&sku=100288810',
    ];
    for (const path of paths) {
      const text = await (await callApi(path)).text();
      expect(text).not.toMatch(/oferta|engañoso|inflado|buen precio|mal precio/i);
    }
  });
});

describe('edge cache', () => {
  // Each test gets its own origin, so the markers one test stores never reach another.
  let origin = '';
  beforeEach(({ task }) => {
    origin = `https://cache-${task.id}.price-tracker-vtex.test`;
  });
  const plain = historyByUrl('https://ni.siman.com/frag-happy-w-100ml-421786/p?skuId=2003926');

  async function simanLastRun(): Promise<Date> {
    const health = (await (await callApi('/v1/health', { origin })).json()) as HealthResponse;
    return new Date(health.stores.find((store) => store.key === 'siman_ni')!.last_success_at!);
  }

  function baseKey(): string {
    return historyCacheKey(origin, parseHistoryQuery(new URL(plain, origin).searchParams));
  }

  it('a URL with ?utm_source=x uses the same cache entry as without it (acceptance #4)', async () => {
    const withUtm = historyByUrl('https://ni.siman.com/frag-happy-w-100ml-421786/p?skuId=2003926&utm_source=x');
    const first = await callApi(plain, { origin });
    expect(first.status).toBe(200);

    // Replace the stored entry with a marker: if the utm request reads the same entry, it gets the marker.
    const cacheKey = withRevision(baseKey(), await simanLastRun());
    expect(await caches.default.match(cacheKey)).toBeDefined();
    await caches.default.put(cacheKey, new Response('"cached marker"', { headers: { 'Cache-Control': 'public, max-age=3600' } }));

    const second = await callApi(withUtm, { origin });
    expect(await second.text()).toBe('"cached marker"');
  });

  it('keeps the edge copy for 6 hours but tells browsers 1 minute, also on a cache hit', async () => {
    await callApi(plain, { origin });
    const stored = await caches.default.match(withRevision(baseKey(), await simanLastRun()));
    expect(stored?.headers.get('Cache-Control')).toBe('public, max-age=21600');

    const hit = await callApi(plain, { origin });
    expect(hit.headers.get('Cache-Control')).toBe('public, max-age=60');
  });

  it('never serves an entry stored before the latest successful run', async () => {
    const lastRun = await simanLastRun();
    const earlierRun = new Date(lastRun.getTime() - 6 * 3_600_000);
    await caches.default.put(
      withRevision(baseKey(), earlierRun),
      new Response('"before the last run"', { headers: { 'Cache-Control': 'public, max-age=3600' } }),
    );

    const response = await callApi(plain, { origin });
    expect(await response.text()).not.toBe('"before the last run"');
  });

  it('gives every run its own key', () => {
    const key = baseKey();
    expect(withRevision(key, new Date('2026-12-01T16:03:36Z'))).not.toBe(withRevision(key, new Date('2026-12-01T22:03:36Z')));
    expect(withRevision(key, null)).toContain('rev=none');
  });
});

describe('fixtures', () => {
  it('every 200 fixture matches history.schema.json', () => {
    for (const fixture of [sinsaNoVariants, simanTwoVariants, statsNull, shortHistory, withGaps]) {
      expectValidSchema(fixture);
    }
  });

  it('the schema rejects extra properties and a non-ISO timestamp', () => {
    expect(validator.validate({ ...sinsaNoVariants, verdict: 'x' }).valid).toBe(false);
    expect(validator.validate({ ...sinsaNoVariants, tracking_since: '2026-08-01 12:00' }).valid).toBe(false);
  });
});
