import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HISTORY_FIXTURES } from '../fixtures/index';
import { mountWidget } from '../src/index';
import type { HistoryResponse, WidgetOptions } from '../src/types';

const FORBIDDEN = /oferta|engañoso|inflado|buen precio|mal precio/i;
const sinsa = HISTORY_FIXTURES['sinsa-no-variants'] as HistoryResponse;
const siman = HISTORY_FIXTURES['siman-2-variants'] as HistoryResponse;

let host: HTMLElement;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-30T19:00:00Z'));
  host = document.createElement('div');
  document.body.append(host);
});

afterEach(() => {
  vi.useRealTimers();
  host.remove();
});

function mount(opts: Partial<WidgetOptions>) {
  return mountWidget({ host, data: null, state: 'loading', ...opts });
}

const shadow = () => host.shadowRoot!;
const text = () => shadow().textContent?.replace(/\s+/g, ' ') ?? '';

describe('mountWidget', () => {
  it('renders inside its own open shadow root', () => {
    mount({});
    expect(host.shadowRoot?.mode).toBe('open');
    expect(document.body.querySelector('.card')).toBeNull();
  });

  it('shows a busy skeleton while loading', () => {
    mount({ state: 'loading' });
    expect(shadow().querySelector('.card')?.getAttribute('aria-busy')).toBe('true');
    expect(shadow().querySelectorAll('.skeleton').length).toBeGreaterThan(0);
  });

  it('explains that the product is not tracked yet, with the live price when known', () => {
    mount({ state: 'not_tracked_yet', livePrice: { price: 522.57, listPrice: 522.57 } });
    expect(text()).toContain('Todavía no tenemos historial de este producto');
    expect(text()).toContain('C$522.57');
  });

  it('offers a retry button on error that calls onRetry', () => {
    const onRetry = vi.fn();
    mount({ state: 'error', onRetry });
    expect(text()).toContain('No pudimos cargar el historial');
    shadow().querySelector<HTMLButtonElement>('.retry')!.click();
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("formats money and dates with the store's currency, locale and timezone", () => {
    const store = { ...sinsa.store, currency: 'USD', locale: 'en-US', timezone: 'Pacific/Kiritimati' };
    mount({ state: 'ready', data: { ...sinsa, store } });

    const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(sinsa.current.price);
    // 2026-08-01T12:00Z is already Aug 2 in Kiritimati (UTC+14) but still Aug 1 in Managua.
    const since = new Intl.DateTimeFormat('en-US', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Pacific/Kiritimati' })
      .format(Date.parse(sinsa.tracking_since))
      .replace(/\./g, '');
    expect(text()).toContain(money);
    expect(text()).toContain(since);
  });

  it('falls back to the error state when ready has no data', () => {
    mount({ state: 'ready', data: null });
    expect(text()).toContain('No pudimos cargar el historial');
  });

  it('shows stats, chips and footer facts when ready', () => {
    mount({ state: 'ready', data: { ...sinsa, events: [] } });
    const stats = [...shadow().querySelectorAll('.stats dd')].map((node) => node.textContent);
    expect(stats).toEqual(['C$522.57', 'C$510.00', 'C$560.00', 'C$540.00']);
    expect([...shadow().querySelectorAll('.chip')].map((node) => node.textContent)).toEqual([
      '-3% vs. su mediana de 90 días (C$540.00)',
      '2% sobre su mínimo histórico (C$510.00)',
    ]);
    expect(text()).toContain('Rastreando desde 1 ago 2026');
    expect(text()).toContain('Actualizado hace 1 hora');
    expect(text()).toContain('Último cambio hace 3 días');
  });

  it('uses a dash for the median and no chips when stats are null', () => {
    mount({ state: 'ready', data: { ...(HISTORY_FIXTURES['stats-null'] as HistoryResponse), events: [] } });
    const stats = [...shadow().querySelectorAll('.stats dd')].map((node) => node.textContent);
    expect(stats).toEqual(['C$899.00', '—', '—', '—']);
    expect(shadow().querySelector('.chips')).toBeNull();
  });

  it('puts the running event and the price from the day before it first', () => {
    // The test clock (Nov 30, 13:00 in Managua) falls on Cyber Monday, right after Black Friday; the cement cost
    // C$540.00 on Nov 26, the day before that sale period.
    mount({ state: 'ready', data: sinsa });
    const chips = [...shadow().querySelectorAll('.chip')].map((node) => node.textContent);
    expect(chips.slice(0, 2)).toEqual([
      'Cyber Monday 2026 · en curso (30 nov)',
      'Precio el día antes de Black Friday 2026 (26 nov): C$540.00',
    ]);
  });

  it('summarises the chart for screen readers', () => {
    mount({ state: 'ready', data: sinsa });
    expect(shadow().querySelector('.chart')?.getAttribute('aria-label')).toBe(
      'Gráfica del historial de precio. Precio actual C$522.57; mínimo C$510.00; máximo C$560.00.',
    );
  });

  it('selects 3 months by default and Todo for histories younger than 90 days', () => {
    mount({ state: 'ready', data: sinsa });
    expect(shadow().querySelector('[aria-pressed="true"]')?.textContent).toBe('3 meses');
  });

  it('selects Todo by default for short histories', () => {
    mount({ state: 'ready', data: HISTORY_FIXTURES['short-history'] as HistoryResponse });
    expect(shadow().querySelector('[aria-pressed="true"]')?.textContent).toBe('Todo');
  });

  it('switches range when a range button is pressed', () => {
    mount({ state: 'ready', data: sinsa });
    shadow().querySelector<HTMLButtonElement>('[data-range="1y"]')!.click();
    expect(shadow().querySelector('[aria-pressed="true"]')?.textContent).toBe('1 año');
  });

  it('keeps the chosen range across updates of the same SKU', () => {
    const widget = mount({ state: 'ready', data: sinsa });
    shadow().querySelector<HTMLButtonElement>('[data-range="1m"]')!.click();
    widget.update({ livePrice: { price: 500, listPrice: 522.57 } });
    expect(shadow().querySelector('[aria-pressed="true"]')?.textContent).toBe('1 mes');
  });

  it('shows the variant selector only when the host handles variant changes', () => {
    mount({ state: 'ready', data: siman });
    expect(shadow().querySelector('select.variant')).toBeNull();
  });

  it('lists variants with the current one selected and reports changes', () => {
    const onVariantChange = vi.fn();
    mount({ state: 'ready', data: siman, onVariantChange });
    const select = shadow().querySelector<HTMLSelectElement>('select.variant')!;
    expect(select.value).toBe('2003926');
    expect(select.options.length).toBe(2);
    select.value = '2003940';
    select.dispatchEvent(new Event('change'));
    expect(onVariantChange).toHaveBeenCalledWith('2003940');
  });

  it('hides the variant selector for single-SKU products', () => {
    mount({ state: 'ready', data: sinsa, onVariantChange: vi.fn() });
    expect(shadow().querySelector('select.variant')).toBeNull();
  });

  it('notes and shows the live page price when it differs from the API', () => {
    mount({ state: 'ready', data: sinsa, livePrice: { price: 499, listPrice: 522.57 } });
    expect(text()).toContain('Precio actual leído de la página');
    expect(shadow().querySelector('.stats dd')?.textContent).toBe('C$499.00');
  });

  it('does not add the live note when the live price matches', () => {
    mount({ state: 'ready', data: sinsa, livePrice: { price: 522.57, listPrice: 522.57 } });
    expect(text()).not.toContain('Precio actual leído de la página');
  });

  it('moves between states on update', () => {
    const widget = mount({ state: 'loading' });
    widget.update({ state: 'ready', data: sinsa });
    expect(shadow().querySelector('.skeleton')).toBeNull();
    expect(text()).toContain('Historial de precio');
    widget.update({ state: 'not_tracked_yet', data: null });
    expect(text()).toContain('Todavía no tenemos historial');
  });

  it('empties the shadow root on destroy and ignores later updates', () => {
    const widget = mount({ state: 'ready', data: sinsa });
    widget.destroy();
    expect(shadow().childNodes.length).toBe(0);
    widget.update({ state: 'error' });
    expect(shadow().childNodes.length).toBe(0);
  });

  it('escapes text coming from the API', () => {
    const data = { ...siman, variants: [{ ...siman.variants[0], name: '<img src=x onerror=alert(1)>' }, siman.variants[1]] };
    mount({ state: 'ready', data, onVariantChange: vi.fn() });
    expect(shadow().querySelector('img')).toBeNull();
  });

  it.each(Object.entries(HISTORY_FIXTURES))('never uses verdict words (%s)', (_name, fixture) => {
    mount({ state: 'ready', data: fixture as HistoryResponse, onVariantChange: vi.fn() });
    expect(text()).not.toMatch(FORBIDDEN);
  });
});
