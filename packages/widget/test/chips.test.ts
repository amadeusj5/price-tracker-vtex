import { describe, expect, it } from 'vitest';
import { buildChips } from '../src/chips';
import { createFormatters } from '../src/format';
import type { HistoryStats } from '../src/types';

const fmt = createFormatters('NIO');

function stats(overrides: Partial<HistoryStats>): HistoryStats {
  return {
    history_days: 120,
    median_price_90d: null,
    pct_vs_median_90d: null,
    min_price_all: null,
    max_price_all: null,
    min_price_90d: null,
    pct_vs_min_all: null,
    list_price_change_30d: null,
    computed_at: '2026-11-30T18:05:00Z',
    ...overrides,
  };
}

describe('buildChips', () => {
  it('shows nothing when stats are not computed yet', () => {
    expect(buildChips(null, fmt)).toEqual([]);
  });

  it('shows nothing when every value is null and history is long enough', () => {
    expect(buildChips(stats({}), fmt)).toEqual([]);
  });

  it('compares with the 90-day median using a signed percentage', () => {
    expect(buildChips(stats({ pct_vs_median_90d: 0.18, median_price_90d: 3400 }), fmt)).toEqual([
      '+18% vs. su mediana de 90 días (C$3,400.00)',
    ]);
    expect(buildChips(stats({ pct_vs_median_90d: -0.125, median_price_90d: 2940 }), fmt)).toEqual([
      '-13% vs. su mediana de 90 días (C$2,940.00)',
    ]);
  });

  it('describes the distance to the all-time minimum', () => {
    expect(buildChips(stats({ pct_vs_min_all: 0.08, min_price_all: 3100 }), fmt)).toEqual([
      '8% sobre su mínimo histórico (C$3,100.00)',
    ]);
    expect(buildChips(stats({ pct_vs_min_all: 0, min_price_all: 3100 }), fmt)).toEqual(['En su mínimo histórico']);
  });

  it("only mentions the crossed-out price change from 5% up, in either direction", () => {
    expect(buildChips(stats({ list_price_change_30d: 0.049 }), fmt)).toEqual([]);
    expect(buildChips(stats({ list_price_change_30d: 0.3 }), fmt)).toEqual([
      'El precio sin descuento subió 30% en los últimos 30 días',
    ]);
    expect(buildChips(stats({ list_price_change_30d: -0.05 }), fmt)).toEqual([
      'El precio sin descuento bajó 5% en los últimos 30 días',
    ]);
  });

  it('warns about short histories under 30 days', () => {
    expect(buildChips(stats({ history_days: 12 }), fmt)).toEqual([
      'Historial de 12 días: las comparaciones serán más útiles con más datos',
    ]);
    expect(buildChips(stats({ history_days: 1 }), fmt)).toEqual([
      'Historial de 1 día: las comparaciones serán más útiles con más datos',
    ]);
    expect(buildChips(stats({ history_days: 0 }), fmt)).toEqual([
      'Historial de menos de 1 día: las comparaciones serán más útiles con más datos',
    ]);
    expect(buildChips(stats({ history_days: 30 }), fmt)).toEqual([]);
  });
});
