/** Money is NUMERIC(12,2): 2 decimals. */
export function toMoney(value: string): number;
export function toMoney(value: string | null): number | null;
export function toMoney(value: string | null): number | null {
  if (value === null) return null;
  return Math.round(Number(value) * 100) / 100;
}

/** Ratios are NUMERIC(6,4) (0.1800 = +18 %): rounding them to 2 decimals would lose precision. */
export function toRatio(value: string | null): number | null {
  if (value === null) return null;
  return Math.round(Number(value) * 10000) / 10000;
}

/** ISO 8601 UTC with seconds precision: "2026-11-30T18:00:00Z". */
export function toIsoUtc(date: Date): string {
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

const managuaDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Managua',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** Commercial events are local calendar dates, so compare them in America/Managua. */
export function toManaguaDate(date: Date): string {
  return managuaDate.format(date);
}
