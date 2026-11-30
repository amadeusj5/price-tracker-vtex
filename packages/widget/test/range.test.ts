import { describe, expect, it } from 'vitest';
import { defaultRange, rangeWindow } from '../src/range';

const DAY = 86_400_000;
const NOW = Date.parse('2026-11-30T18:00:00Z');

describe('ranges', () => {
  it('defaults to 3 months, or everything while tracking is younger than 90 days', () => {
    expect(defaultRange('2026-08-01T12:00:00Z', NOW)).toBe('3m');
    expect(defaultRange('2026-09-15T12:00:00Z', NOW)).toBe('all');
  });

  it('starts each range at now minus its length', () => {
    expect(rangeWindow('1m', '2025-01-01T00:00:00Z', NOW)).toEqual({ from: NOW - 30 * DAY, to: NOW });
    expect(rangeWindow('1y', '2025-01-01T00:00:00Z', NOW)).toEqual({ from: NOW - 365 * DAY, to: NOW });
  });

  it('never starts before tracking began', () => {
    const since = '2026-11-18T12:00:00Z';
    expect(rangeWindow('1y', since, NOW).from).toBe(Date.parse(since));
    expect(rangeWindow('all', since, NOW).from).toBe(Date.parse(since));
  });

  it('spans at least one day so a single point is visible', () => {
    expect(rangeWindow('all', '2026-11-30T12:00:00Z', NOW)).toEqual({ from: NOW - DAY, to: NOW });
  });
});
