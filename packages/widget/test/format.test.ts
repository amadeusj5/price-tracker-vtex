import { describe, expect, it } from 'vitest';
import { createFormatters, formatAbsPct, formatSignedPct } from '../src/format';

const fmt = createFormatters('NIO');
const NOW = Date.parse('2026-11-30T18:00:00Z');

describe('format', () => {
  it('formats money as NIO in es-NI', () => {
    expect(fmt.money(3360)).toBe('C$3,360.00');
    expect(fmt.money(522.57)).toBe('C$522.57');
  });

  it('formats dates in America/Managua, not UTC', () => {
    expect(fmt.date('2026-11-30T03:00:00Z')).toBe('29 nov 2026');
    expect(fmt.date('2026-11-30T06:00:00Z')).toBe('30 nov 2026');
  });

  it('formats relative times in Spanish', () => {
    expect(fmt.relative('2026-11-30T17:59:40Z', NOW)).toBe('hace un momento');
    expect(fmt.relative('2026-11-30T17:15:00Z', NOW)).toBe('hace 45 minutos');
    expect(fmt.relative('2026-11-30T15:00:00Z', NOW)).toBe('hace 3 horas');
    expect(fmt.relative('2026-11-27T06:00:00Z', NOW)).toBe('hace 3 días');
    expect(fmt.relative('2026-08-01T12:00:00Z', NOW)).toBe('hace 4 meses');
  });

  it('rounds percentages to whole numbers with sign', () => {
    expect(formatSignedPct(0.18)).toBe('+18%');
    expect(formatSignedPct(-0.0323)).toBe('-3%');
    expect(formatSignedPct(0.004)).toBe('0%');
    expect(formatAbsPct(-0.3125)).toBe('31%');
  });
});
