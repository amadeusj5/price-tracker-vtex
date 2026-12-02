import { EVENT_CRON, REGULAR_CRON } from '../../worker/src/schedule';
import { nextCronTime } from './cron';
import { EVENTS, type CommercialEvent } from './events.generated';
import { STORES } from './stores.generated';
import type { CollectSchedule, ScheduledEvent } from './types';

// Same rule as collector/src/collector/main.py: an event's window opens this many days before it starts.
export const EVENT_LEAD_DAYS = 7;

function calendarDay(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone }).format(at);
}

function shiftDay(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function appliesTo(event: CommercialEvent, country: string): boolean {
  return event.countries.length === 0 || event.countries.includes(country);
}

function inWindow(event: CommercialEvent, day: string): boolean {
  return shiftDay(event.start, -EVENT_LEAD_DAYS) <= day && day <= event.end;
}

/** Stores an event-slot run would collect at `at`: those inside one of their country's event windows, on their own calendar day. */
export function storesInEventWindow(at: Date, events: readonly CommercialEvent[] = EVENTS): string[] {
  return STORES.filter((store) => {
    const day = calendarDay(at, store.timezone);
    return events.some((event) => appliesTo(event, store.country) && inWindow(event, day));
  }).map((store) => store.key);
}

function toScheduled(event: CommercialEvent): ScheduledEvent {
  return { name: event.name, windowStart: shiftDay(event.start, -EVENT_LEAD_DAYS), start: event.start, end: event.end };
}

// Event slots fire every 2 h, but collect nothing while no store is inside a window; look ahead a few days for one that does.
const EVENT_SLOT_LOOKAHEAD = 12 * 12;

export function collectSchedule(now: Date, events: readonly CommercialEvent[] = EVENTS): CollectSchedule {
  const nextRegular = nextCronTime(REGULAR_CRON, now);

  let nextEventSlot: { at: string; stores: string[] } | null = null;
  let cursor = now;
  for (let i = 0; i < EVENT_SLOT_LOOKAHEAD; i++) {
    cursor = nextCronTime(EVENT_CRON, cursor);
    if (cursor.getTime() > nextRegular.getTime()) break;
    const stores = storesInEventWindow(cursor, events);
    if (stores.length > 0) {
      nextEventSlot = { at: cursor.toISOString(), stores };
      break;
    }
  }

  const today = calendarDay(now, STORES[0]?.timezone ?? 'UTC');
  const active = events.find((event) => inWindow(event, today)) ?? null;
  const upcoming = [...events].filter((event) => shiftDay(event.start, -EVENT_LEAD_DAYS) > today).sort((a, b) => a.start.localeCompare(b.start))[0] ?? null;

  const next = nextEventSlot && Date.parse(nextEventSlot.at) < nextRegular.getTime()
    ? { at: nextEventSlot.at, kind: 'event' as const, stores: nextEventSlot.stores }
    : { at: nextRegular.toISOString(), kind: 'regular' as const, stores: STORES.map((store) => store.key) };

  return {
    next,
    regularCron: REGULAR_CRON,
    eventCron: EVENT_CRON,
    activeEvent: active ? toScheduled(active) : null,
    upcomingEvent: upcoming ? toScheduled(upcoming) : null,
  };
}
