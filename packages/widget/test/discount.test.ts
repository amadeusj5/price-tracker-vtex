import { describe, expect, it } from 'vitest';
import { HISTORY_FIXTURES } from '../fixtures/index';
import { buildDiscountRows } from '../src/discount';
import { createFormatters } from '../src/format';
import type { HistoryPoint, HistoryResponse } from '../src/types';

const fmt = createFormatters('NIO', 'es-NI', 'America/Managua');
const NOW = Date.parse('2026-11-30T18:00:00Z');
const base = HISTORY_FIXTURES['sinsa-no-variants'] as HistoryResponse;

function point(t: string, price: number, listPrice: number, available = true): HistoryPoint {
  return { t, price, list_price: listPrice, available };
}

function history(series: HistoryPoint[], trackingSince = '2026-08-01T00:00:00Z'): HistoryResponse {
  const last = series[series.length - 1];
  return {
    ...base,
    series,
    gaps: [],
    tracking_since: trackingSince,
    current: { price: last.price, list_price: last.list_price, available: last.available, checked_at: '2026-11-30T18:00:00Z' },
  };
}

// The store raises the crossed-out price, then cuts the sale price against it.
const raisedThenCut = history([
  point('2026-08-01T00:00:00Z', 1724.35, 1724.35),
  point('2026-11-02T12:00:00Z', 1724.35, 2299.13),
  point('2026-11-28T12:00:00Z', 1119, 2299.13),
]);

describe('buildDiscountRows', () => {
  it('shows nothing when the store shows no crossed-out price above the sale price', () => {
    const data = history([point('2026-08-01T00:00:00Z', 500, 500)]);
    expect(buildDiscountRows(data, 500, 500, NOW, fmt)).toEqual([]);
  });

  it('puts the advertised discount next to the change from the previous price', () => {
    const rows = buildDiscountRows(raisedThenCut, 1119, 2299.13, NOW, fmt);
    expect(rows[0]).toEqual({
      label: 'Anunciado por la tienda',
      value: '-51%',
      detail: 'sobre C$2,299.13 (precio tachado)',
    });
    expect(rows[1].label).toBe('Contra su precio anterior');
    expect(rows[1].value).toBe('-35%');
    expect(rows[1].detail).toMatch(/^sobre C\$1,724\.35 \(del 31 jul al 28 nov\)$/);
  });

  it('counts the days the product sold at the crossed-out price', () => {
    const rows = buildDiscountRows(raisedThenCut, 1119, 2299.13, NOW, fmt);
    expect(rows[2]).toEqual({ label: 'Días a C$2,299.13 en los últimos 90', value: '0', detail: '' });

    const soldAtList = history([
      point('2026-08-01T00:00:00Z', 2299.13, 2299.13),
      point('2026-11-20T00:00:00Z', 1119, 2299.13),
    ]);
    expect(buildDiscountRows(soldAtList, 1119, 2299.13, NOW, fmt)[2].value).toBe('79');
  });

  it('skips price flips shorter than 3 days when looking for the previous price', () => {
    const data = history([
      point('2026-08-01T00:00:00Z', 1000, 1500),
      point('2026-11-25T00:00:00Z', 1400, 1500),
      point('2026-11-26T00:00:00Z', 900, 1500),
    ]);
    const rows = buildDiscountRows(data, 900, 1500, NOW, fmt);
    expect(rows[1].value).toBe('-10%');
    expect(rows[1].detail).toContain('C$1,000.00');
  });

  it('leaves out the previous price when no earlier price held for 3 days', () => {
    const data = history(
      [point('2026-11-27T00:00:00Z', 1400, 1500), point('2026-11-28T00:00:00Z', 900, 1500)],
      '2026-11-27T00:00:00Z',
    );
    const rows = buildDiscountRows(data, 900, 1500, NOW, fmt);
    expect(rows.map((row) => row.label)).toEqual(['Anunciado por la tienda', 'Días a C$1,500.00 en 4 de historial']);
  });

  it('does not count days out of stock at the crossed-out price', () => {
    const data = history([
      point('2026-08-01T00:00:00Z', 1500, 1500, false),
      point('2026-11-20T00:00:00Z', 900, 1500),
    ]);
    expect(buildDiscountRows(data, 900, 1500, NOW, fmt)[2].value).toBe('0');
  });
});
