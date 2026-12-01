import { describe, expect, it } from 'vitest';
import { joinList, MESSAGES } from '../src/messages';

describe('messages built from config/stores.yaml', () => {
  it('joins lists the Spanish way', () => {
    expect(joinList(['A'], 'o')).toBe('A');
    expect(joinList(['A', 'B'], 'o')).toBe('A o B');
    expect(joinList(['A', 'B', 'C'], 'y')).toBe('A, B y C');
  });

  it('names every configured store and its main host', () => {
    expect(MESSAGES.empty).toBe('Pega el enlace de un producto de SINSA, Simán Nicaragua, Walmart Nicaragua o La Unión');
    expect(MESSAGES.unsupported_store).toBe('Por ahora solo funciona con sinsa.com.ni, ni.siman.com, walmart.com.ni y launion.com.ni');
  });
});
