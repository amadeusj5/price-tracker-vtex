import { stepPoints } from './segments';
import type { HistoryResponse } from './types';

const DAY_MS = 86_400_000;
const PRICE_EPSILON = 0.005;
// Shorter stretches are flips between runs, not a price the product actually held.
const MIN_PREVIOUS_DAYS = 3;

export interface PriceRun {
  price: number;
  from: number;
  to: number;
}

/** Equal to the cent: any one-cent difference counts. */
export function samePrice(a: number, b: number): boolean {
  return Math.abs(a - b) < PRICE_EPSILON;
}

/** Consecutive points with the same sale price, ignoring list-price and stock changes. */
export function priceRuns(data: HistoryResponse, currentPrice: number, now: number): PriceRun[] {
  const runs: PriceRun[] = [];
  for (const point of stepPoints(data)) {
    const last = runs[runs.length - 1];
    if (last && samePrice(last.price, point.price)) continue;
    if (last) last.to = point.t;
    runs.push({ price: point.price, from: point.t, to: now });
  }

  const last = runs[runs.length - 1];
  if (last && !samePrice(last.price, currentPrice)) {
    runs.push({ price: currentPrice, from: now, to: now });
  }
  return runs;
}

/** The latest price, before the one in effect at t, that held for at least MIN_PREVIOUS_DAYS. */
export function previousPriceAt(runs: PriceRun[], t: number): PriceRun | null {
  let index = runs.length - 1;
  while (index > 0 && runs[index].from > t) index--;
  for (let i = index - 1; i >= 0; i--) {
    if (runs[i].to - runs[i].from >= MIN_PREVIOUS_DAYS * DAY_MS) return runs[i];
  }
  return null;
}

/** (price - reference) / reference, or null when the store shows no discount over the sale price. */
export function advertisedDiscount(price: number, listPrice: number | null): number | null {
  if (listPrice === null || listPrice - price < PRICE_EPSILON) return null;
  return (price - listPrice) / listPrice;
}
