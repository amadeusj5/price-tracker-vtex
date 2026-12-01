import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HISTORY_FIXTURES } from '../fixtures/index';
import { mountWidget } from '../src/index';
import { selectedEventBand } from '../src/panel';
import type { HistoryResponse } from '../src/types';

const TZ = 'America/Managua';
const siman = HISTORY_FIXTURES['siman-2-variants'] as HistoryResponse;
const statsNull = HISTORY_FIXTURES['stats-null'] as HistoryResponse;

describe('selectedEventBand', () => {
  it("covers the event's whole days on the store calendar", () => {
    const blackFriday = siman.events.findIndex((event) => event.name === 'Black Friday 2026');
    const band = selectedEventBand(siman, blackFriday, TZ)!;
    expect(new Date(band.from).toISOString()).toBe('2026-11-27T06:00:00.000Z');
    expect(new Date(band.to).toISOString()).toBe('2026-11-30T06:00:00.000Z');
  });

  it('is null with no event selected or an index that does not exist', () => {
    expect(selectedEventBand(siman, null, TZ)).toBeNull();
    expect(selectedEventBand(siman, 9, TZ)).toBeNull();
  });
});

describe('chart panel', () => {
  let host: HTMLElement;
  const shadow = () => host.shadowRoot!;
  const pressed = (selector: string) => shadow().querySelector(selector)?.getAttribute('aria-pressed');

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

  it('opens with the sale price and the all-time minimum on, and the panel expanded', () => {
    mountWidget({ host, state: 'ready', data: siman });

    expect(pressed('button[data-layer="price"]')).toBe('true');
    expect(pressed('button[data-layer="listPrice"]')).toBe('false');
    expect(shadow().querySelector('.panel-toggle')?.getAttribute('aria-expanded')).toBe('true');
    expect(pressed('button[data-layer="median"]')).toBe('false');
    expect(pressed('button[data-layer="minimum"]')).toBe('true');
    expect([...shadow().querySelectorAll('button[data-event]')].map((b) => b.getAttribute('aria-pressed'))).toEqual([
      'false',
      'false',
    ]);
  });

  it('toggles a line and keeps one event selected at a time', () => {
    mountWidget({ host, state: 'ready', data: siman });

    shadow().querySelector<HTMLButtonElement>('button[data-layer="median"]')!.click();
    shadow().querySelector<HTMLButtonElement>('button[data-event="0"]')!.click();
    shadow().querySelector<HTMLButtonElement>('button[data-event="1"]')!.click();

    expect(pressed('button[data-layer="median"]')).toBe('true');
    expect(pressed('button[data-event="0"]')).toBe('false');
    expect(pressed('button[data-event="1"]')).toBe('true');

    shadow().querySelector<HTMLButtonElement>('button[data-event="1"]')!.click();
    expect(pressed('button[data-event="1"]')).toBe('false');
  });

  it('lists each event with its days', () => {
    mountWidget({ host, state: 'ready', data: siman });
    const days = shadow().querySelector('button[data-event="0"] .layer-value')?.textContent;
    expect(days).toBe('del 27 nov al 29 nov');
  });

  it('leaves out references without data and the events section without events', () => {
    mountWidget({ host, state: 'ready', data: { ...statsNull, events: [] } });

    expect(shadow().querySelector('button[data-layer="median"]')).toBeNull();
    expect(shadow().querySelector('button[data-layer="minimum"]')).toBeNull();
    expect(shadow().querySelector('button[data-event]')).toBeNull();
  });
});
