import { describe, expect, it } from 'vitest';
import { HISTORY_FIXTURES } from '../fixtures/index';
import { buildEventChips, eventStatus } from '../src/events';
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

describe('buildEventChips', () => {
  it('names the running event with its days', () => {
    const chips = buildEventChips({ ...siman, events: [blackFriday] }, Date.parse('2026-11-28T18:00:00Z'), TZ, fmt);
    expect(chips).toEqual(['Black Friday 2026 · en curso (del 27 nov al 29 nov)']);
  });

  it('says when the event ended', () => {
    const chips = buildEventChips({ ...siman, events: [blackFriday] }, Date.parse('2026-12-02T18:00:00Z'), TZ, fmt);
    expect(chips).toEqual(['Black Friday 2026 terminó hace 3 días']);
  });

  it('has no chips without a current or recent event', () => {
    expect(buildEventChips({ ...siman, events: [] }, Date.parse('2026-12-02T18:00:00Z'), TZ, fmt)).toEqual([]);
  });
});
