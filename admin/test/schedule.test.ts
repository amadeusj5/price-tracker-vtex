import { describe, expect, it } from 'vitest';
import { EVENT_CRON, REGULAR_CRON } from '../../worker/src/schedule';
import { nextCronTime } from '../src/cron';
import { collectSchedule, storesInEventWindow } from '../src/schedule';
import { STORES } from '../src/stores.generated';

const at = (iso: string) => new Date(iso);
const event = (name: string, start: string, end: string, countries: string[] = ['NI']) => ({ name, start, end, countries });

describe('nextCronTime', () => {
  it('finds the next regular slot, every 6 h at :07 UTC', () => {
    expect(nextCronTime(REGULAR_CRON, at('2026-12-02T12:00:00Z')).toISOString()).toBe('2026-12-02T12:07:00.000Z');
    expect(nextCronTime(REGULAR_CRON, at('2026-12-02T12:07:00Z')).toISOString()).toBe('2026-12-02T18:07:00.000Z');
    expect(nextCronTime(REGULAR_CRON, at('2026-12-02T18:30:00Z')).toISOString()).toBe('2026-12-03T00:07:00.000Z');
  });

  it('finds the next event slot from its hour list', () => {
    expect(nextCronTime(EVENT_CRON, at('2026-12-02T12:30:00Z')).toISOString()).toBe('2026-12-02T14:07:00.000Z');
    expect(nextCronTime(EVENT_CRON, at('2026-12-02T23:00:00Z')).toISOString()).toBe('2026-12-03T02:07:00.000Z');
  });

  it('handles ranges and month ends', () => {
    expect(nextCronTime('0 9-11 * * *', at('2026-12-31T23:00:00Z')).toISOString()).toBe('2027-01-01T09:00:00.000Z');
  });

  it('refuses expressions it cannot compute', () => {
    expect(() => nextCronTime('0 0 1 * *', at('2026-12-02T00:00:00Z'))).toThrow();
    expect(() => nextCronTime('61 * * * *', at('2026-12-02T00:00:00Z'))).toThrow();
    expect(() => nextCronTime('* *', at('2026-12-02T00:00:00Z'))).toThrow();
  });
});

describe('storesInEventWindow', () => {
  const christmas = [event('Navidad', '2026-12-20', '2026-12-25')];

  it('includes the stores of the event country from 7 days before its start to its end', () => {
    expect(storesInEventWindow(at('2026-12-13T18:00:00Z'), christmas)).toEqual(STORES.map((store) => store.key));
    expect(storesInEventWindow(at('2026-12-25T18:00:00Z'), christmas)).toHaveLength(STORES.length);
    expect(storesInEventWindow(at('2026-12-12T18:00:00Z'), christmas)).toEqual([]);
  });

  it('judges the day in the store time zone, not UTC', () => {
    // 2026-12-13 02:00 UTC is still 2026-12-12 in Managua (UTC−6).
    expect(storesInEventWindow(at('2026-12-13T02:00:00Z'), christmas)).toEqual([]);
  });

  it('skips events of other countries', () => {
    expect(storesInEventWindow(at('2026-12-21T18:00:00Z'), [event('Otro', '2026-12-20', '2026-12-25', ['CR'])])).toEqual([]);
  });
});

describe('collectSchedule', () => {
  it('without an event window the next run is the regular slot for every store', () => {
    const schedule = collectSchedule(at('2026-12-02T13:00:00Z'), [event('Navidad', '2026-12-20', '2026-12-25')]);
    expect(schedule.next).toEqual({ at: '2026-12-02T18:07:00.000Z', kind: 'regular', stores: STORES.map((store) => store.key) });
    expect(schedule.activeEvent).toBeNull();
    expect(schedule.upcomingEvent).toEqual({ name: 'Navidad', windowStart: '2026-12-13', start: '2026-12-20', end: '2026-12-25' });
  });

  it('inside an event window an earlier event slot comes first', () => {
    const schedule = collectSchedule(at('2026-12-21T13:00:00Z'), [event('Navidad', '2026-12-20', '2026-12-25')]);
    expect(schedule.next.at).toBe('2026-12-21T14:07:00.000Z');
    expect(schedule.next.kind).toBe('event');
    expect(schedule.activeEvent?.name).toBe('Navidad');
    expect(schedule.upcomingEvent).toBeNull();
  });
});
