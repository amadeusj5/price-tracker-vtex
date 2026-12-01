import { formatSignedPct, type Formatters } from './format';
import { buildSegments, stepPoints } from './segments';
import type { HistoryResponse } from './types';

const DAY_MS = 86_400_000;
const PRICE_EPSILON = 0.005;
// Shorter stretches are flips between runs, not a price the product actually held.
const MIN_PREVIOUS_DAYS = 3;
const LIST_PRICE_WINDOW_DAYS = 90;

interface PriceRun {
  price: number;
  from: number;
  to: number;
}

export interface DiscountRow {
  label: string;
  value: string;
  detail: string;
}

function samePrice(a: number, b: number): boolean {
  return Math.abs(a - b) < PRICE_EPSILON;
}

/** Consecutive points with the same sale price, ignoring list-price and stock changes. */
function priceRuns(data: HistoryResponse, currentPrice: number, now: number): PriceRun[] {
  const runs: PriceRun[] = [];
  for (const point of stepPoints(data)) {
    const last = runs[runs.length - 1];
    if (last && samePrice(last.price, point.price)) continue;
    if (last) last.to = point.t;
    runs.push({ price: point.price, from: point.t, to: now });
  }

  const last = runs[runs.length - 1];
  if (last && !samePrice(last.price, currentPrice)) {
    last.to = now;
    runs.push({ price: currentPrice, from: now, to: now });
  }
  return runs;
}

/** The latest price, before the current one, that held for at least MIN_PREVIOUS_DAYS. */
function previousPrice(runs: PriceRun[]): PriceRun | null {
  for (let i = runs.length - 2; i >= 0; i--) {
    if (runs[i].to - runs[i].from >= MIN_PREVIOUS_DAYS * DAY_MS) return runs[i];
  }
  return null;
}

/** Whole days, within the window, on which the product was on sale at exactly the list price. */
function daysAtPrice(data: HistoryResponse, price: number, window: { from: number; to: number }): number {
  let total = 0;
  for (const segment of buildSegments(data, window)) {
    if (segment.price !== null && segment.available && samePrice(segment.price, price)) {
      total += segment.to - segment.from;
    }
  }
  return Math.floor(total / DAY_MS);
}

/**
 * The store's advertised discount next to the change from the price the product actually held before
 * (docs/widget.md). Only when the store shows a crossed-out price above the sale price.
 */
export function buildDiscountRows(
  data: HistoryResponse,
  currentPrice: number,
  listPrice: number,
  now: number,
  fmt: Formatters,
): DiscountRow[] {
  if (listPrice - currentPrice < PRICE_EPSILON) return [];

  const rows: DiscountRow[] = [
    {
      label: 'Anunciado por la tienda',
      value: formatSignedPct((currentPrice - listPrice) / listPrice),
      detail: `sobre ${fmt.money(listPrice)} (precio tachado)`,
    },
  ];

  const previous = previousPrice(priceRuns(data, currentPrice, now));
  if (previous) {
    rows.push({
      label: 'Contra su precio anterior',
      value: formatSignedPct((currentPrice - previous.price) / previous.price),
      detail: `sobre ${fmt.money(previous.price)} (del ${fmt.dateShort(previous.from)} al ${fmt.dateShort(previous.to)})`,
    });
  }

  const trackedFrom = Date.parse(data.tracking_since);
  const windowFrom = Math.max(trackedFrom, now - LIST_PRICE_WINDOW_DAYS * DAY_MS);
  const windowDays = Math.max(1, Math.round((now - windowFrom) / DAY_MS));
  const period = windowDays >= LIST_PRICE_WINDOW_DAYS ? `en los últimos ${LIST_PRICE_WINDOW_DAYS}` : `en ${windowDays} de historial`;
  rows.push({
    label: `Días a ${fmt.money(listPrice)} ${period}`,
    value: String(daysAtPrice(data, listPrice, { from: windowFrom, to: now })),
    detail: '',
  });
  return rows;
}
