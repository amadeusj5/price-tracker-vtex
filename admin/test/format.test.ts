import { describe, expect, it } from 'vitest';
import { formatAgo, formatChange, formatDuration, formatMoney, formatSeconds, formatUntil } from '../web/src/format';

describe('formatChange', () => {
  it('signs the rounded percentage', () => {
    expect(formatChange(-0.35)).toBe('−35 %');
    expect(formatChange(0.221)).toBe('+22 %');
    expect(formatChange(0.001)).toBe('0 %');
    expect(formatChange(321.59)).toBe('+32,159 %');
    expect(formatChange(-0.999)).toBe('−100 %');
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

describe('formatMoney', () => {
  it('always shows córdobas with two decimals and thousands separators', () => {
    expect(formatMoney(865)).toBe('C$865.00');
    expect(formatMoney(33.5)).toBe('C$33.50');
    expect(formatMoney(1798.875)).toBe('C$1,798.88');
    expect(formatMoney(10000000)).toBe('C$10,000,000.00');
  });
});

describe('formatUntil', () => {
  const now = Date.parse('2026-12-03T12:00:00Z');
  it('always shows seconds, with minutes and hours when there are some', () => {
    expect(formatUntil('2026-12-03T14:14:05Z', now)).toBe('en 2 h 14 min 05 s');
    expect(formatUntil('2026-12-03T13:00:00Z', now)).toBe('en 1 h 00 min 00 s');
    expect(formatUntil('2026-12-03T12:09:03Z', now)).toBe('en 9 min 03 s');
    expect(formatUntil('2026-12-03T12:00:42Z', now)).toBe('en 42 s');
  });

  it('never counts below zero', () => {
    expect(formatUntil('2026-12-03T11:59:00Z', now)).toBe('en 0 s');
  });
});
