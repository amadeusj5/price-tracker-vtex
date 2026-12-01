import type {
  HistoryEvent,
  HistoryGap,
  HistoryPoint,
  HistoryResponse,
  HistoryStats,
  HistoryVariant,
} from './contract';
import { EVENTS } from './events.generated';
import { toIsoUtc, toLocalDate, toMoney, toRatio } from './format';
import type { SelectedSkuRow, TimelineRow, VariantRow } from './queries';
import type { StoreConfig } from './stores';

const GAP_THRESHOLD_MS = 36 * 60 * 60 * 1000;

export interface HistoryInput {
  store: StoreConfig;
  selected: SelectedSkuRow;
  variants: VariantRow[];
  timeline: TimelineRow[];
  now: Date;
}

function buildStats(row: SelectedSkuRow): HistoryStats | null {
  if (row.stats_computed_at === null || row.history_days === null) return null;
  return {
    history_days: row.history_days,
    median_price_90d: toMoney(row.median_price_90d),
    pct_vs_median_90d: toRatio(row.pct_vs_median_90d),
    min_price_all: toMoney(row.min_price_all),
    max_price_all: toMoney(row.max_price_all),
    min_price_90d: toMoney(row.min_price_90d),
    pct_vs_min_all: toRatio(row.pct_vs_min_all),
    list_price_change_30d: toRatio(row.list_price_change_30d),
    computed_at: toIsoUtc(row.stats_computed_at),
  };
}

function buildVariants(rows: VariantRow[]): HistoryVariant[] {
  return rows.map((row) => ({
    sku_id: row.sku_id,
    name: row.name,
    current_price: toMoney(row.current_price),
    available: row.current_available,
  }));
}

/**
 * Events of the store's country (or of every country) that overlap [first day tracked, today], both as
 * calendar days of the store.
 */
export function eventsInRange(trackingSince: Date, now: Date, store: StoreConfig): HistoryEvent[] {
  const firstDay = toLocalDate(trackingSince, store.timezone);
  const today = toLocalDate(now, store.timezone);
  const ownEvents = EVENTS.filter((event) => event.countries.length === 0 || event.countries.includes(store.country));
  return ownEvents.filter((event) => event.end >= firstDay && event.start <= today).map((event) => ({
    name: event.name,
    start: event.start,
    end: event.end,
  }));
}

/**
 * A store that has gone more than 36 h without a successful run is still inside a gap: without
 * it the chart would extend the last known price as a flat line over days nobody measured.
 */
function openGapUntilNow(lastSuccessAt: Date | null, firstEventAt: Date, now: Date): HistoryGap | null {
  const from = lastSuccessAt !== null && lastSuccessAt > firstEventAt ? lastSuccessAt : firstEventAt;
  if (now.getTime() - from.getTime() <= GAP_THRESHOLD_MS) return null;
  return { from: toIsoUtc(from), to: toIsoUtc(now) };
}

/** Returns null when the SKU has no price events yet, which the API reports as not tracked. */
export function buildHistory(input: HistoryInput): HistoryResponse | null {
  const { store, selected, now } = input;

  const series: HistoryPoint[] = [];
  const gaps: HistoryGap[] = [];
  const pointTimes: Date[] = [];
  let lastSuccessAt: Date | null = null;
  for (const row of input.timeline) {
    if (row.kind === 'last_success') {
      lastSuccessAt = row.t;
    } else if (row.kind === 'point') {
      pointTimes.push(row.t);
      series.push({
        t: toIsoUtc(row.t),
        price: toMoney(row.price),
        list_price: toMoney(row.list_price),
        available: row.available,
      });
    } else {
      gaps.push({ from: toIsoUtc(row.t), to: toIsoUtc(row.t_end) });
    }
  }

  if (series.length === 0) return null;

  const firstEventAt = pointTimes[0];
  const lastEventAt = pointTimes[pointTimes.length - 1];
  const lastPoint = series[series.length - 1];

  const openGap = openGapUntilNow(lastSuccessAt, firstEventAt, now);
  if (openGap) gaps.push(openGap);

  return {
    store: {
      key: store.key,
      name: store.name,
      currency: store.currency,
      country: store.country,
      locale: store.locale,
      timezone: store.timezone,
    },
    product: {
      product_id: selected.product_id,
      name: selected.product_name,
      brand: selected.brand,
      url: `${store.base_url}/${selected.link_text}/p`,
    },
    sku: { sku_id: selected.sku_id, name: selected.sku_name, images: selected.image_urls ?? [] },
    variants: store.variants ? buildVariants(input.variants) : [],
    current: {
      // skus.current_* are nullable; the last event always has values.
      price: toMoney(selected.current_price) ?? lastPoint.price,
      list_price: toMoney(selected.current_list_price) ?? lastPoint.list_price,
      available: selected.current_available ?? lastPoint.available,
      checked_at: toIsoUtc(selected.last_checked_at),
    },
    series,
    gaps,
    stats: buildStats(selected),
    events: eventsInRange(firstEventAt, now, store),
    tracking_since: toIsoUtc(firstEventAt),
    last_price_change_at: toIsoUtc(lastEventAt),
  };
}
