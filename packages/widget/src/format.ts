export const DEFAULT_LOCALE = 'es-NI';
export const DEFAULT_TIME_ZONE = 'America/Managua';

const DAY_MS = 86_400_000;

const offsetFormatters = new Map<string, Intl.DateTimeFormat>();

/** Offset of timeZone from UTC at that instant, in ms (negative west of UTC). */
function timeZoneOffsetMs(instant: number, timeZone: string): number {
  let formatter = offsetFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    offsetFormatters.set(timeZone, formatter);
  }
  const parts = Object.fromEntries(formatter.formatToParts(instant).map((part) => [part.type, part.value]));
  const wallClockAsUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
  );
  return wallClockAsUtc - Math.floor(instant / 1000) * 1000;
}

/** UTC instant of 00:00 on a "YYYY-MM-DD" calendar day in timeZone, daylight saving included. */
export function startOfLocalDay(day: string, timeZone: string): number {
  const [year, month, date] = day.split('-').map(Number);
  const midnightAsUtc = Date.UTC(year, month - 1, date);
  const firstGuess = midnightAsUtc - timeZoneOffsetMs(midnightAsUtc, timeZone);
  return midnightAsUtc - timeZoneOffsetMs(firstGuess, timeZone);
}

export interface Formatters {
  money(value: number): string;
  moneyShort(value: number): string;
  date(value: number | string): string;
  dateShort(value: number | string): string;
  /** "18:00" in the store's timezone. */
  time(value: number | string): string;
  relative(value: number | string, now: number): string;
}

function toMs(value: number | string): number {
  return typeof value === 'number' ? value : Date.parse(value);
}

export function createFormatters(
  currency: string,
  locale: string = DEFAULT_LOCALE,
  timeZone: string = DEFAULT_TIME_ZONE,
): Formatters {
  const money = new Intl.NumberFormat(locale, { style: 'currency', currency });
  const moneyShort = new Intl.NumberFormat(locale, { style: 'currency', currency, maximumFractionDigits: 0 });
  const fullDate = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric', timeZone });
  const shortDate = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', timeZone });
  const time = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone });
  const relative = new Intl.RelativeTimeFormat(locale, { numeric: 'always' });

  // Some ICU versions add a trailing dot to abbreviated months ("nov."); the spec wants "d MMM yyyy".
  const stripDots = (text: string) => text.replace(/\./g, '');

  return {
    money: (value) => money.format(value),
    moneyShort: (value) => moneyShort.format(value),
    date: (value) => stripDots(fullDate.format(toMs(value))),
    dateShort: (value) => stripDots(shortDate.format(toMs(value))),
    time: (value) => time.format(toMs(value)),
    relative: (value, now) => formatRelative(relative, now - toMs(value)),
  };
}

function formatRelative(rtf: Intl.RelativeTimeFormat, elapsedMs: number): string {
  const elapsed = Math.max(0, elapsedMs);
  const minutes = Math.floor(elapsed / 60_000);
  if (minutes < 1) return 'hace un momento';
  if (minutes < 60) return rtf.format(-minutes, 'minute');
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return rtf.format(-hours, 'hour');
  const days = Math.floor(elapsed / DAY_MS);
  if (days < 30) return rtf.format(-days, 'day');
  if (days < 365) return rtf.format(-Math.floor(days / 30), 'month');
  return rtf.format(-Math.floor(days / 365), 'year');
}

/** Rounded to a whole percent, with an explicit sign ("+18%", "-3%", "0%"). */
export function formatSignedPct(ratio: number): string {
  const rounded = roundPct(ratio);
  if (rounded === 0) return '0%';
  return rounded > 0 ? `+${rounded}%` : `${rounded}%`;
}

export function formatAbsPct(ratio: number): string {
  return `${Math.abs(roundPct(ratio))}%`;
}

/** Half away from zero, so -12.5% and +12.5% round to the same magnitude. */
function roundPct(ratio: number): number {
  const pct = ratio * 100;
  return Math.sign(pct) * Math.round(Math.abs(pct));
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
