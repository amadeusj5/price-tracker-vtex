import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HISTORY_FIXTURES } from '../fixtures/index';
import { mountWidget } from '../src/index';
import { eventComparison } from '../src/panel';
import type { HistoryResponse } from '../src/types';

const TZ = 'America/Managua';
const siman = HISTORY_FIXTURES['siman-2-variants'] as HistoryResponse;
const statsNull = HISTORY_FIXTURES['stats-null'] as HistoryResponse;

describe('eventComparison', () => {
  it('gives the price before the event and the lowest price during it', () => {
    const blackFriday = siman.events.findIndex((event) => event.name === 'Black Friday 2026');
    const comparison = eventComparison(siman, blackFriday, TZ)!;

    expect(comparison.before).toBe(3675);
    expect(comparison.during).toBe(2572.5);
    expect(new Date(comparison.from).toISOString()).toBe('2026-11-27T06:00:00.000Z');
    expect(new Date(comparison.to).toISOString()).toBe('2026-11-30T06:00:00.000Z');
  });

  it('compares back-to-back events against the day before the first one', () => {
    const cyberMonday = siman.events.findIndex((event) => event.name === 'Cyber Monday 2026');
    const comparison = eventComparison(siman, cyberMonday, TZ)!;

    expect(comparison.beforeEvent.name).toBe('Black Friday 2026');
    expect(comparison.before).toBe(3675);
  });

  it('is null for an event index that does not exist', () => {
    expect(eventComparison(siman, 9, TZ)).toBeNull();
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

  it('opens with both price lines on and references and events off', () => {
    mountWidget({ host, state: 'ready', data: siman });

    expect(pressed('button[data-layer="price"]')).toBe('true');
    expect(pressed('button[data-layer="listPrice"]')).toBe('true');
    expect(pressed('button[data-layer="median"]')).toBe('false');
    expect(pressed('button[data-layer="minimum"]')).toBe('false');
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

  it('shows each event with the price before it and the lowest price during it', () => {
    mountWidget({ host, state: 'ready', data: siman });
    const facts = shadow().querySelector('button[data-event="0"] .layer-value')?.textContent;
    expect(facts).toBe('Antes C$3,675.00 · durante C$2,572.50');
  });

  it('leaves out references without data and the events section without events', () => {
    mountWidget({ host, state: 'ready', data: { ...statsNull, events: [] } });

    expect(shadow().querySelector('button[data-layer="median"]')).toBeNull();
    expect(shadow().querySelector('button[data-layer="minimum"]')).toBeNull();
    expect(shadow().querySelector('button[data-event]')).toBeNull();
  });
});
