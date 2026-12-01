import { describe, expect, it } from 'vitest';
import { HISTORY_FIXTURES } from '../fixtures/index';
import { advertisedDiscount, previousPriceAt, priceRuns } from '../src/discount';
import type { HistoryPoint, HistoryResponse } from '../src/types';

const NOW = Date.parse('2026-11-30T18:00:00Z');
const base = HISTORY_FIXTURES['sinsa-no-variants'] as HistoryResponse;

function point(t: string, price: number, listPrice: number): HistoryPoint {
  return { t, price, list_price: listPrice, available: true };
}

function history(series: HistoryPoint[]): HistoryResponse {
  const last = series[series.length - 1];
  return {
    ...base,
    series,
    gaps: [],
    current: { price: last.price, list_price: last.list_price, available: true, checked_at: '2026-11-30T18:00:00Z' },
  };
}

describe('priceRuns', () => {
  it('merges points that only change the price without discount', () => {
    const data = history([
      point('2026-08-01T00:00:00Z', 1724.35, 1724.35),
      point('2026-11-02T12:00:00Z', 1724.35, 2299.13),
      point('2026-11-28T12:00:00Z', 1119, 2299.13),
    ]);
    expect(priceRuns(data, 1119, NOW).map((run) => run.price)).toEqual([1724.35, 1119]);
  });

  it('adds the live price as its own run when it differs from the last one', () => {
    const data = history([point('2026-08-01T00:00:00Z', 1000, 1000)]);
    expect(priceRuns(data, 900, NOW).map((run) => run.price)).toEqual([1000, 900]);
  });
});

describe('previousPriceAt', () => {
  const runs = priceRuns(
    history([
      point('2026-08-01T00:00:00Z', 1000, 1500),
      point('2026-11-25T00:00:00Z', 1400, 1500),
      point('2026-11-26T00:00:00Z', 900, 1500),
    ]),
    900,
    NOW,
  );

  it('skips prices that held less than 3 days', () => {
    expect(previousPriceAt(runs, Date.parse('2026-11-29T00:00:00Z'))?.price).toBe(1000);
  });

  it('looks back from the price in effect at the hovered date', () => {
    expect(previousPriceAt(runs, Date.parse('2026-11-25T12:00:00Z'))?.price).toBe(1000);
  });

  it('has no previous price on the first stretch', () => {
    expect(previousPriceAt(runs, Date.parse('2026-09-01T00:00:00Z'))).toBeNull();
  });
});

describe('advertisedDiscount', () => {
  it('compares the sale price with the price without discount', () => {
    expect(advertisedDiscount(1119, 2299.13)).toBeCloseTo(-0.5133, 4);
  });

  it('is null when the store shows no higher price', () => {
    expect(advertisedDiscount(500, 500)).toBeNull();
    expect(advertisedDiscount(500, null)).toBeNull();
  });
});
