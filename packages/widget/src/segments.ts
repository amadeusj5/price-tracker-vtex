import { startOfLocalDay } from './format';
import type { HistoryEvent, HistoryGap, HistoryResponse } from './types';

export interface Segment {
  from: number;
  to: number;
  /** null → no data for this stretch (a gap or before tracking started). */
  price: number | null;
  listPrice: number | null;
  available: boolean | null;
  gap: boolean;
}

export interface TimeBand {
  from: number;
  to: number;
  name?: string;
}

export interface StepPoint {
  t: number;
  price: number;
  listPrice: number;
  available: boolean;
}

const PRICE_EPSILON = 0.005;

export function stepPoints(data: HistoryResponse): StepPoint[] {
  const points: StepPoint[] = data.series.map((point) => ({
    t: Date.parse(point.t),
    price: point.price,
    listPrice: point.list_price,
    available: point.available,
  }));
  points.sort((a, b) => a.t - b.t);

  const last = points[points.length - 1];
  const checkedAt = Date.parse(data.current.checked_at);
  const currentDiffers =
    !last || last.price !== data.current.price || last.listPrice !== data.current.list_price;
  if (currentDiffers && (!last || checkedAt > last.t)) {
    points.push({
      t: checkedAt,
      price: data.current.price,
      listPrice: data.current.list_price,
      available: data.current.available,
    });
  }
  return points;
}

/** Live price differs from what the API last saw. */
export function hasLivePriceDifference(data: HistoryResponse, livePrice?: { price: number; listPrice: number }): boolean {
  if (!livePrice) return false;
  return Math.abs(livePrice.price - data.current.price) > PRICE_EPSILON;
}

function parseGaps(gaps: HistoryGap[]): TimeBand[] {
  return gaps
    .map((gap) => ({ from: Date.parse(gap.from), to: Date.parse(gap.to) }))
    .filter((gap) => gap.to > gap.from)
    .sort((a, b) => a.from - b.from);
}

/** Event dates are calendar days of the store, so each band runs from local midnight to local midnight. */
export function eventBands(events: HistoryEvent[], timeZone: string): TimeBand[] {
  return events.map((event) => ({
    name: event.name,
    from: startOfLocalDay(event.start, timeZone),
    to: startOfLocalDay(nextDay(event.end), timeZone),
  }));
}

function nextDay(day: string): string {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, date + 1)).toISOString().slice(0, 10);
}

export function clipBands(bands: TimeBand[], from: number, to: number): TimeBand[] {
  return bands
    .filter((band) => band.to > from && band.from < to)
    .map((band) => ({ ...band, from: Math.max(band.from, from), to: Math.min(band.to, to) }));
}

/**
 * Turns the step series into contiguous stretches over [from, to]. Gaps become null stretches so the
 * chart never draws a flat line over missing data. A live price (extension) takes over at the very end.
 */
export function buildSegments(
  data: HistoryResponse,
  window: { from: number; to: number },
  livePrice?: { price: number; listPrice: number },
): Segment[] {
  const points = stepPoints(data);
  const gaps = parseGaps(data.gaps);
  const { from, to } = window;

  const breaks = new Set<number>([from, to]);
  for (const point of points) breaks.add(point.t);
  for (const gap of gaps) {
    breaks.add(gap.from);
    breaks.add(gap.to);
  }
  const sorted = [...breaks].filter((t) => t >= from && t <= to).sort((a, b) => a - b);

  const segments: Segment[] = [];
  for (let i = 0; i < sorted.length - 1; i++) {
    const start = sorted[i];
    const end = sorted[i + 1];
    const inGap = gaps.some((gap) => gap.from <= start && end <= gap.to);
    const active = inGap ? undefined : valueAt(points, start);

    const segment: Segment = active
      ? {
          from: start,
          to: end,
          price: active.price,
          listPrice: active.listPrice,
          available: active.available,
          gap: false,
        }
      : { from: start, to: end, price: null, listPrice: null, available: null, gap: inGap };

    const previous = segments[segments.length - 1];
    if (previous && sameValues(previous, segment)) {
      previous.to = end;
    } else {
      segments.push(segment);
    }
  }

  if (hasLivePriceDifference(data, livePrice)) applyLivePrice(segments, livePrice!, to - from);
  return segments;
}

/** The live price takes over a short final stretch so it is visible at the right edge of the chart. */
function applyLivePrice(segments: Segment[], livePrice: { price: number; listPrice: number }, span: number): void {
  const last = segments[segments.length - 1];
  if (!last || last.price === null) return;
  const liveFrom = Math.max(last.from, last.to - Math.max(1, span * 0.02));
  const live: Segment = {
    from: liveFrom,
    to: last.to,
    price: livePrice.price,
    listPrice: livePrice.listPrice,
    available: true,
    gap: false,
  };
  if (liveFrom === last.from) {
    segments[segments.length - 1] = live;
  } else {
    last.to = liveFrom;
    segments.push(live);
  }
}

function valueAt(points: StepPoint[], t: number): StepPoint | undefined {
  let found: StepPoint | undefined;
  for (const point of points) {
    if (point.t <= t) found = point;
    else break;
  }
  return found;
}

function sameValues(a: Segment, b: Segment): boolean {
  return a.price === b.price && a.listPrice === b.listPrice && a.available === b.available && a.gap === b.gap;
}

export function segmentAt(segments: Segment[], t: number): Segment | undefined {
  return segments.find((segment) => segment.from <= t && t < segment.to) ?? segments[segments.length - 1];
}

/**
 * uPlot data (seconds on x). Each stretch emits its start and a closing point 1 ms before the next one, so
 * stepped paths stop exactly where a stretch ends. The crossed-out (list) price is hidden where it equals the price.
 */
export function toChartData(segments: Segment[]): [number[], (number | null)[], (number | null)[]] {
  const xs: number[] = [];
  const prices: (number | null)[] = [];
  const listPrices: (number | null)[] = [];

  segments.forEach((segment, index) => {
    const listPrice = visibleListPrice(segment);
    const isLast = index === segments.length - 1;
    xs.push(segment.from / 1000);
    prices.push(segment.price);
    listPrices.push(listPrice);

    const closeAt = isLast ? segment.to : segment.to - 1;
    if (closeAt > segment.from) {
      xs.push(closeAt / 1000);
      prices.push(segment.price);
      listPrices.push(listPrice);
    }
  });
  return [xs, prices, listPrices];
}

export function visibleListPrice(segment: Segment): number | null {
  if (segment.price === null || segment.listPrice === null) return null;
  return Math.abs(segment.listPrice - segment.price) < PRICE_EPSILON ? null : segment.listPrice;
}
