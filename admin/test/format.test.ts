import { describe, expect, it } from 'vitest';
import { formatAgo, formatChange, formatDuration, formatSeconds } from '../web/src/format';

describe('formatChange', () => {
  it('signs the rounded percentage', () => {
    expect(formatChange(-0.35)).toBe('−35 %');
    expect(formatChange(0.221)).toBe('+22 %');
    expect(formatChange(0.001)).toBe('0 %');
  });
});

describe('formatSeconds and formatDuration', () => {
  it('uses seconds, minutes, then hours', () => {
    expect(formatSeconds(45)).toBe('45 s');
    expect(formatSeconds(660)).toBe('11 min');
    expect(formatSeconds(3900)).toBe('1 h 05 min');
  });

  it('has no duration for a run still running', () => {
    expect(formatDuration('2026-12-01T00:00:00Z', null)).toBeNull();
    expect(formatDuration('2026-12-01T00:00:00Z', '2026-12-01T00:10:00Z')).toBe('10 min');
  });
});

describe('formatAgo', () => {
  const now = Date.parse('2026-12-02T12:00:00Z');
  it('counts minutes, then hours', () => {
    expect(formatAgo('2026-12-02T11:59:50Z', now)).toBe('hace menos de 1 min');
    expect(formatAgo('2026-12-02T11:57:00Z', now)).toBe('hace 3 min');
    expect(formatAgo('2026-12-02T11:00:00Z', now)).toBe('hace 1 hora');
    expect(formatAgo('2026-12-02T09:00:00Z', now)).toBe('hace 3 horas');
  });
});
