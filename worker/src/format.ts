/** Money is NUMERIC(12,2): 2 decimals. */
export function toMoney(value: string): number;
export function toMoney(value: string | null): number | null;
export function toMoney(value: string | null): number | null {
  if (value === null) return null;
  return Math.round(Number(value) * 100) / 100;
}

/** Ratios are NUMERIC(8,4) (0.1800 = +18 %): rounding them to 2 decimals would lose precision. */
export function toRatio(value: string | null): number | null {
  if (value === null) return null;
  return Math.round(Number(value) * 10000) / 10000;
}

/** ISO 8601 UTC with seconds precision: "2026-11-30T18:00:00Z". */
export function toIsoUtc(date: Date): string {
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

const localDateFormatters = new Map<string, Intl.DateTimeFormat>();

/** "YYYY-MM-DD" calendar day of that instant in timeZone. */
export function toLocalDate(date: Date, timeZone: string): string {
  let formatter = localDateFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
    localDateFormatters.set(timeZone, formatter);
  }
  return formatter.format(date);
}
