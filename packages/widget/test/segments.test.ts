import { describe, expect, it } from 'vitest';
import { HISTORY_FIXTURES } from '../fixtures/index';
import { buildSegments, clipBands, eventBands, toChartData } from '../src/segments';
import type { HistoryResponse } from '../src/types';

const NOW = Date.parse('2026-11-30T19:00:00Z');
const withGaps = HISTORY_FIXTURES['with-gaps'] as HistoryResponse;
const sinsa = HISTORY_FIXTURES['sinsa-no-variants'] as HistoryResponse;

function windowFrom(iso: string) {
  return { from: Date.parse(iso), to: NOW };
}

describe('buildSegments', () => {
  it('turns each gap into a stretch without price so no line is drawn over it', () => {
    const segments = buildSegments(withGaps, windowFrom(withGaps.tracking_since));
    const gapSegments = segments.filter((segment) => segment.gap);
    expect(gapSegments.map(({ from, to }) => [new Date(from).toISOString(), new Date(to).toISOString()])).toEqual([
      ['2026-10-12T00:00:00.000Z', '2026-10-14T06:00:00.000Z'],
      ['2026-11-19T18:00:00.000Z', '2026-11-21T12:00:00.000Z'],
    ]);
    expect(gapSegments.every((segment) => segment.price === null && segment.listPrice === null)).toBe(true);
  });

  it('holds each price until the next change (step function)', () => {
    const segments = buildSegments(sinsa, windowFrom(sinsa.tracking_since));
    const firstDrop = segments.find((segment) => segment.price === 510);
    expect(firstDrop && new Date(firstDrop.from).toISOString()).toBe('2026-09-10T06:00:00.000Z');
    expect(firstDrop && new Date(firstDrop.to).toISOString()).toBe('2026-09-24T18:00:00.000Z');
  });

  it('extends the last price up to now', () => {
    const segments = buildSegments(sinsa, windowFrom(sinsa.tracking_since));
    const last = segments[segments.length - 1];
    expect(last.to).toBe(NOW);
    expect(last.price).toBe(522.57);
  });

  it('starts with the price in effect at the window start, not the first point', () => {
    const segments = buildSegments(sinsa, windowFrom('2026-10-01T00:00:00Z'));
    expect(segments[0].from).toBe(Date.parse('2026-10-01T00:00:00Z'));
    expect(segments[0].price).toBe(540);
  });

  it('leaves the stretch before tracking began empty', () => {
    const segments = buildSegments(sinsa, windowFrom('2026-07-01T00:00:00Z'));
    expect(segments[0].price).toBeNull();
    expect(segments[0].gap).toBe(false);
  });

  it('uses current.price when it is newer than the last series point', () => {
    const data: HistoryResponse = {
      ...sinsa,
      current: { ...sinsa.current, price: 500, list_price: 540, checked_at: '2026-11-30T18:00:00Z' },
    };
    const last = buildSegments(data, windowFrom(sinsa.tracking_since)).at(-1)!;
    expect(last.price).toBe(500);
    expect(last.from).toBe(Date.parse('2026-11-30T18:00:00Z'));
  });

  it('draws the live page price at the end only when it differs', () => {
    const window = windowFrom(sinsa.tracking_since);
    const live = buildSegments(sinsa, window, { price: 499, listPrice: 522.57 });
    expect(live.at(-1)).toMatchObject({ price: 499, to: NOW });
    expect(live.at(-2)?.price).toBe(522.57);

    const same = buildSegments(sinsa, window, { price: 522.57, listPrice: 522.57 });
    expect(same.at(-1)?.price).toBe(522.57);
    expect(same.some((segment) => segment.price === 499)).toBe(false);
  });
});

describe('toChartData', () => {
  it("hides the crossed-out price where it equals the price and breaks lines at gaps", () => {
    const [xs, prices, listPrices] = toChartData(buildSegments(withGaps, windowFrom(withGaps.tracking_since)));
    expect(xs.length).toBe(prices.length);
    expect([...xs].sort((a, b) => a - b)).toEqual(xs);
    const at = (iso: string) => xs.indexOf(Date.parse(iso) / 1000);
    expect(prices[at('2026-10-12T00:00:00Z')]).toBeNull();
    expect(listPrices[at('2026-10-01T12:00:00Z')]).toBeNull();
    expect(prices[at('2026-11-21T12:00:00Z')]).toBe(312);
    expect(listPrices[at('2026-11-21T12:00:00Z')]).toBe(345);
  });

  it('closes every stretch 1 ms before the next so steps end exactly at the change', () => {
    const [xs, prices] = toChartData(buildSegments(withGaps, windowFrom(withGaps.tracking_since)));
    const gapStart = Date.parse('2026-10-12T00:00:00Z') / 1000;
    const closing = xs.indexOf(gapStart - 0.001);
    expect(closing).toBeGreaterThan(-1);
    expect(prices[closing]).toBe(345);
  });
});

describe('event bands', () => {
  it('covers whole Managua calendar days (UTC-6)', () => {
    const [band] = eventBands([{ name: 'Black Friday 2026', start: '2026-11-27', end: '2026-11-29' }], 'America/Managua');
    expect(new Date(band.from).toISOString()).toBe('2026-11-27T06:00:00.000Z');
    expect(new Date(band.to).toISOString()).toBe('2026-11-30T06:00:00.000Z');
  });

  it("follows the store's timezone, daylight saving included", () => {
    // Madrid switches to summer time (UTC+2) on 2027-03-28, in the middle of this event.
    const [band] = eventBands([{ name: 'Semana', start: '2027-03-27', end: '2027-03-28' }], 'Europe/Madrid');
    expect(new Date(band.from).toISOString()).toBe('2027-03-26T23:00:00.000Z');
    expect(new Date(band.to).toISOString()).toBe('2027-03-28T22:00:00.000Z');
  });

  it('clips bands to the visible window', () => {
    const bands = eventBands([{ name: 'Cyber Monday 2026', start: '2026-11-30', end: '2026-11-30' }], 'America/Managua');
    expect(clipBands(bands, 0, Date.parse('2026-11-30T12:00:00Z'))[0].to).toBe(Date.parse('2026-11-30T12:00:00Z'));
    expect(clipBands(bands, 0, Date.parse('2026-11-01T00:00:00Z'))).toEqual([]);
  });
});
