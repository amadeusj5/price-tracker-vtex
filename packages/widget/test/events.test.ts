import { describe, expect, it } from 'vitest';
import { HISTORY_FIXTURES } from '../fixtures/index';
import { buildEventChips, eventStatus, firstOfRun, priceBeforeEvent } from '../src/events';
import { createFormatters } from '../src/format';
import type { HistoryResponse } from '../src/types';

const TZ = 'America/Managua';
const siman = HISTORY_FIXTURES['siman-2-variants'] as HistoryResponse;
const fmt = createFormatters('NIO', 'es-NI', TZ);
const blackFriday = { name: 'Black Friday 2026', start: '2026-11-27', end: '2026-11-29' };
const cyberMonday = { name: 'Cyber Monday 2026', start: '2026-11-30', end: '2026-11-30' };

describe('eventStatus', () => {
  it('is active from the first to the last day of the event, on the store calendar', () => {
    expect(eventStatus([blackFriday], Date.parse('2026-11-27T06:00:00Z'), TZ)).toEqual({ event: blackFriday, state: 'active' });
    // 05:00 UTC on Nov 30 is still Nov 29 in Managua.
    expect(eventStatus([blackFriday], Date.parse('2026-11-30T05:00:00Z'), TZ)?.state).toBe('active');
  });

  it('reports the latest event that ended within a week, then nothing', () => {
    const events = [blackFriday, cyberMonday];
    expect(eventStatus(events, Date.parse('2026-12-01T18:00:00Z'), TZ)).toEqual({ event: cyberMonday, state: 'ended', daysAgo: 1 });
    expect(eventStatus(events, Date.parse('2026-12-07T18:00:00Z'), TZ)).toEqual({ event: cyberMonday, state: 'ended', daysAgo: 7 });
    expect(eventStatus(events, Date.parse('2026-12-08T18:00:00Z'), TZ)).toBeNull();
  });

  it('is null before any event starts', () => {
    expect(eventStatus([blackFriday], Date.parse('2026-11-20T18:00:00Z'), TZ)).toBeNull();
  });
});

describe('priceBeforeEvent', () => {
  it('takes the price in force at the end of the day before the event', () => {
    // The 50 ml perfume cost C$3,675.00 from Nov 10 until the Black Friday drop on Nov 27.
    expect(priceBeforeEvent(siman, blackFriday, TZ)?.price).toBe(3675);
  });

  it('is null when tracking started after the day before the event', () => {
    const late = { ...siman, series: siman.series.filter((point) => point.t >= '2026-11-27') };
    expect(priceBeforeEvent(late, blackFriday, TZ)).toBeNull();
  });

  it('is null when that moment falls inside a data gap', () => {
    const gapped = { ...siman, gaps: [{ from: '2026-11-26T00:00:00Z', to: '2026-11-28T00:00:00Z' }] };
    expect(priceBeforeEvent(gapped, blackFriday, TZ)).toBeNull();
  });
});

describe('buildEventChips', () => {
  it('names the running event with its days and the price from the day before', () => {
    const chips = buildEventChips({ ...siman, events: [blackFriday] }, Date.parse('2026-11-28T18:00:00Z'), TZ, fmt);
    expect(chips).toEqual([
      'Black Friday 2026 · en curso (del 27 nov al 29 nov)',
      `Precio el día antes de Black Friday 2026 (26 nov): ${fmt.money(3675)}`,
    ]);
  });

  it('says when the event ended', () => {
    const chips = buildEventChips({ ...siman, events: [blackFriday] }, Date.parse('2026-12-02T18:00:00Z'), TZ, fmt);
    expect(chips[0]).toBe('Black Friday 2026 terminó hace 3 días');
  });

  it('has no chips without a current or recent event', () => {
    expect(buildEventChips({ ...siman, events: [] }, Date.parse('2026-12-02T18:00:00Z'), TZ, fmt)).toEqual([]);
  });
});

describe('back-to-back events', () => {
  it('finds the first event of a run of touching events', () => {
    const events = [blackFriday, cyberMonday];
    expect(firstOfRun(cyberMonday, events)).toBe(blackFriday);
    expect(firstOfRun(blackFriday, events)).toBe(blackFriday);
    const apart = { name: 'Navidad', start: '2026-12-24', end: '2026-12-25' };
    expect(firstOfRun(apart, [...events, apart])).toBe(apart);
  });

  it('compares against the day before Black Friday while Cyber Monday is the latest event', () => {
    const chips = buildEventChips({ ...siman, events: [blackFriday, cyberMonday] }, Date.parse('2026-12-01T18:00:00Z'), TZ, fmt);
    expect(chips).toEqual([
      'Cyber Monday 2026 terminó ayer',
      `Precio el día antes de Black Friday 2026 (26 nov): ${fmt.money(3675)}`,
    ]);
  });
});
