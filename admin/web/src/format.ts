// Display helpers for the dashboard; Nicaragua's locale and time zone, like the stores.
const LOCALE = 'es-NI';
const TIME_ZONE = 'America/Managua';

const integer = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 0 });
// Every store sells in córdobas: prices always show as C$ with exactly two decimals.
const money = new Intl.NumberFormat(LOCALE, {
  style: 'currency',
  currency: 'NIO',
  currencyDisplay: 'narrowSymbol',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const dateTime = new Intl.DateTimeFormat(LOCALE, { timeZone: TIME_ZONE, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
const shortDay = new Intl.DateTimeFormat(LOCALE, { timeZone: 'UTC', day: 'numeric', month: 'short' });

export function formatInteger(value: number): string {
  return integer.format(value);
}

export function formatMoney(value: number): string {
  return money.format(value);
}

export function formatDateTime(iso: string): string {
  return dateTime.format(new Date(iso));
}

/** A YYYY-MM-DD calendar day, as "2 dic". */
export function formatDay(day: string): string {
  return shortDay.format(new Date(`${day}T00:00:00Z`));
}

const weekdayDay = new Intl.DateTimeFormat('es-NI', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' });

/** A calendar day with its weekday: "2026-12-03" → "jueves, 3 de diciembre". */
export function formatWeekday(day: string): string {
  return weekdayDay.format(new Date(`${day}T00:00:00Z`));
}

/** Signed percentage of a fraction: −0.35 → "−35 %", 0.221 → "+22 %". */
export function formatChange(fraction: number): string {
  const percent = Math.round(fraction * 100);
  if (percent === 0) return '0 %';
  const size = integer.format(Math.abs(percent));
  return percent > 0 ? `+${size} %` : `−${size} %`;
}

/** Run length from start to finish: "45 s", "11 min", "1 h 05 min"; null while it is still running. */
export function formatDuration(startedAt: string, finishedAt: string | null): string | null {
  if (finishedAt === null) return null;
  return formatSeconds(Math.max(0, Math.round((Date.parse(finishedAt) - Date.parse(startedAt)) / 1000)));
}

export function formatSeconds(seconds: number): string {
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return `${hours} h ${String(minutes % 60).padStart(2, '0')} min`;
}

/** "hace 3 min" for a moment before `now`. */
export function formatAgo(iso: string, now: number = Date.now()): string {
  const minutes = Math.max(0, Math.round((now - Date.parse(iso)) / 60000));
  if (minutes < 1) return 'hace menos de 1 min';
  if (minutes < 60) return `hace ${minutes} min`;
  const hours = Math.round(minutes / 60);
  return hours === 1 ? 'hace 1 hora' : `hace ${hours} horas`;
}

/** Countdown to a moment after `now`, always with seconds: "en 2 h 14 min 05 s", "en 9 min 03 s", "en 42 s". */
export function formatUntil(iso: string, now: number = Date.now()): string {
  const total = Math.max(0, Math.ceil((Date.parse(iso) - now) / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = String(total % 60).padStart(2, '0');
  if (hours > 0) return `en ${hours} h ${String(minutes).padStart(2, '0')} min ${seconds} s`;
  if (minutes > 0) return `en ${minutes} min ${seconds} s`;
  return `en ${total} s`;
}

/** A YYYY-MM-DD calendar day range, as "27 nov – 29 nov", or one day. */
export function formatDayRange(start: string, end: string): string {
  return start === end ? formatDay(start) : `${formatDay(start)} – ${formatDay(end)}`;
}
