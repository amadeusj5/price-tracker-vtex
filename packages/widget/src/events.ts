import { startOfLocalDay, type Formatters } from './format';
import type { HistoryEvent, HistoryResponse } from './types';

const DAY_MS = 86_400_000;
// An event stays worth mentioning for a week after it ends.
const RECENT_DAYS = 7;

const localDayFormatters = new Map<string, Intl.DateTimeFormat>();

/** "YYYY-MM-DD" calendar day of an instant in timeZone. */
export function localDay(instant: number, timeZone: string): string {
  let formatter = localDayFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
    localDayFormatters.set(timeZone, formatter);
  }
  return formatter.format(instant);
}

function daysBetween(fromDay: string, toDay: string): number {
  return Math.round((Date.parse(`${toDay}T00:00:00Z`) - Date.parse(`${fromDay}T00:00:00Z`)) / DAY_MS);
}

export type EventStatus =
  | { event: HistoryEvent; state: 'active' }
  | { event: HistoryEvent; state: 'ended'; daysAgo: number };

/** The event running today on the store's calendar, or else the one that ended most recently within a week. */
export function eventStatus(events: HistoryEvent[], now: number, timeZone: string): EventStatus | null {
  const today = localDay(now, timeZone);
  const active = events.find((event) => event.start <= today && today <= event.end);
  if (active) return { event: active, state: 'active' };

  const recent = events
    .filter((event) => event.end < today && daysBetween(event.end, today) <= RECENT_DAYS)
    .sort((a, b) => (a.end < b.end ? 1 : -1))[0];
  return recent ? { event: recent, state: 'ended', daysAgo: daysBetween(recent.end, today) } : null;
}

/**
 * The price in force at the end of the day before the event started, if the product was already tracked then and
 * that moment was not inside a data gap.
 */
export function priceBeforeEvent(
  data: HistoryResponse,
  event: HistoryEvent,
  timeZone: string,
): { day: number; price: number } | null {
  const lastMomentBefore = startOfLocalDay(event.start, timeZone) - 1;
  const inGap = data.gaps.some((gap) => Date.parse(gap.from) <= lastMomentBefore && lastMomentBefore < Date.parse(gap.to));
  if (inGap) return null;

  let price: number | null = null;
  for (const point of [...data.series].sort((a, b) => Date.parse(a.t) - Date.parse(b.t))) {
    if (Date.parse(point.t) > lastMomentBefore) break;
    price = point.price;
  }
  return price === null ? null : { day: lastMomentBefore, price };
}

function previousDay(day: string): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) - DAY_MS).toISOString().slice(0, 10);
}

/**
 * Back-to-back events (Black Friday, then Cyber Monday) form one sale period: the useful "before" price is the one
 * before the first of them, not a day inside the previous event.
 */
export function firstOfRun(event: HistoryEvent, events: HistoryEvent[]): HistoryEvent {
  let first = event;
  for (;;) {
    const dayBefore = previousDay(first.start);
    const touching = events.find((other) => other !== first && other.start < first.start && other.end >= dayBefore);
    if (!touching) return first;
    first = touching;
  }
}

function eventDays(event: HistoryEvent, timeZone: string, fmt: Formatters): string {
  const start = fmt.dateShort(startOfLocalDay(event.start, timeZone));
  if (event.start === event.end) return start;
  return `del ${start} al ${fmt.dateShort(startOfLocalDay(event.end, timeZone))}`;
}

/** Neutral facts about the current or latest commercial event (docs/widget.md). */
export function buildEventChips(data: HistoryResponse, now: number, timeZone: string, fmt: Formatters): string[] {
  const status = eventStatus(data.events, now, timeZone);
  if (!status) return [];

  const { event } = status;
  const chips =
    status.state === 'active'
      ? [`${event.name} · en curso (${eventDays(event, timeZone, fmt)})`]
      : [`${event.name} terminó ${status.daysAgo === 1 ? 'ayer' : `hace ${status.daysAgo} días`}`];

  const runStart = firstOfRun(event, data.events);
  const before = priceBeforeEvent(data, runStart, timeZone);
  if (before) chips.push(`Precio el día antes de ${runStart.name} (${fmt.dateShort(before.day)}): ${fmt.money(before.price)}`);
  return chips;
}
