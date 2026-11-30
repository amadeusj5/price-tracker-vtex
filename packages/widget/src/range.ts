export type RangeKey = '1m' | '3m' | '1y' | 'all';

const DAY_MS = 86_400_000;

export const RANGES: ReadonlyArray<{ key: RangeKey; label: string; days: number | null }> = [
  { key: '1m', label: '1 mes', days: 30 },
  { key: '3m', label: '3 meses', days: 90 },
  { key: '1y', label: '1 año', days: 365 },
  { key: 'all', label: 'Todo', days: null },
];

/** 3 months by default, or everything while the product has been tracked for less than 90 days. */
export function defaultRange(trackingSince: string, now: number): RangeKey {
  const trackedMs = now - Date.parse(trackingSince);
  return trackedMs < 90 * DAY_MS ? 'all' : '3m';
}

/** Never starts before tracking began, and always spans at least one day so a single point is visible. */
export function rangeWindow(key: RangeKey, trackingSince: string, now: number): { from: number; to: number } {
  const trackingStart = Date.parse(trackingSince);
  const days = RANGES.find((range) => range.key === key)?.days ?? null;
  let from = days === null ? trackingStart : Math.max(trackingStart, now - days * DAY_MS);
  if (now - from < DAY_MS) from = now - DAY_MS;
  return { from, to: now };
}
