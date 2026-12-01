import { describe, expect, it } from 'vitest';
import { buildHistory } from '../src/history';
import type { SelectedSkuRow, TimelineRow } from '../src/queries';
import { storeByKey } from '../src/stores';

const sinsa = storeByKey('sinsa_ni')!;

const selected: SelectedSkuRow = {
  product_pk: '1',
  product_id: '100397771',
  link_text: 'cemento-gris-canal-425kgs-100397771',
  product_name: 'CEMENTO GRIS CANAL 42.5KGS',
  brand: 'Cemex',
  sku_pk: '1',
  sku_id: '100397771',
  sku_name: 'CEMENTO GRIS CANAL 42.5KGS',
  image_urls: [],
  current_price: '522.57',
  current_list_price: '522.57',
  current_available: true,
  last_checked_at: new Date('2026-12-01T00:00:00Z'),
  stats_computed_at: null,
  history_days: null,
  median_price_90d: null,
  pct_vs_median_90d: null,
  min_price_all: null,
  max_price_all: null,
  min_price_90d: null,
  pct_vs_min_all: null,
  list_price_change_30d: null,
};

function point(t: string): TimelineRow {
  return { kind: 'point', t: new Date(t), t_end: null, price: '522.57', list_price: '522.57', available: true };
}

function lastSuccess(t: string | null): TimelineRow {
  return { kind: 'last_success', t: t === null ? null : new Date(t), t_end: null, price: null, list_price: null, available: null };
}

function gapsAt(now: string, timeline: TimelineRow[]) {
  return buildHistory({ store: sinsa, selected, variants: [], timeline, now: new Date(now) })!.gaps;
}

describe('gap still open at request time', () => {
  const timeline = [point('2026-11-01T12:00:00Z'), lastSuccess('2026-12-01T00:00:00Z')];

  it('runs from the last successful run to now after more than 36 h', () => {
    expect(gapsAt('2026-12-05T00:00:00Z', timeline)).toEqual([
      { from: '2026-12-01T00:00:00Z', to: '2026-12-05T00:00:00Z' },
    ]);
  });

  it('is not added at exactly 36 h', () => {
    expect(gapsAt('2026-12-02T12:00:00Z', timeline)).toEqual([]);
  });

  it('starts at the first sighting when the store never had a successful run', () => {
    expect(gapsAt('2026-11-05T00:00:00Z', [point('2026-11-01T12:00:00Z'), lastSuccess(null)])).toEqual([
      { from: '2026-11-01T12:00:00Z', to: '2026-11-05T00:00:00Z' },
    ]);
  });

  it('starts at the first sighting when the last success predates it', () => {
    expect(gapsAt('2026-11-05T00:00:00Z', [point('2026-11-01T12:00:00Z'), lastSuccess('2026-10-20T00:00:00Z')])).toEqual([
      { from: '2026-11-01T12:00:00Z', to: '2026-11-05T00:00:00Z' },
    ]);
  });
});
