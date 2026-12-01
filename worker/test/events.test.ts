import { describe, expect, it } from 'vitest';
import { EVENTS } from '../src/events.generated';
import { eventsInRange } from '../src/history';
import { storeByKey } from '../src/stores';

const sinsa = storeByKey('sinsa_ni')!;
const salvador = { ...sinsa, key: 'demo_sv', country: 'SV', timezone: 'America/El_Salvador' } as unknown as typeof sinsa;

describe('events in the response', () => {
  it("only lists events of the store's country", () => {
    const blackFriday = EVENTS.find((event) => event.name === 'Black Friday 2026')!;
    expect(blackFriday.countries).toEqual(['NI']);

    const trackedSince = new Date('2026-11-01T12:00:00Z');
    const now = new Date('2026-12-15T12:00:00Z');

    expect(eventsInRange(trackedSince, now, sinsa).map((event) => event.name)).toContain('Black Friday 2026');
    expect(eventsInRange(trackedSince, now, salvador)).toEqual([]);
  });

  it("compares dates on the store's calendar", () => {
    // 05:00 UTC on Nov 30 is still Nov 29 in Managua: Cyber Monday (Nov 30) has not started there.
    const trackedSince = new Date('2026-11-20T12:00:00Z');
    const names = eventsInRange(trackedSince, new Date('2026-11-30T05:00:00Z'), sinsa).map((event) => event.name);

    expect(names).toContain('Black Friday 2026');
    expect(names).not.toContain('Cyber Monday 2026');
  });
});
