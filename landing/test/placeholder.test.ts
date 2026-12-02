import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { rotatePlaceholder } from '../src/placeholder';

const TEXTS = ['https://a.com/…/p', 'https://b.com/…/p'];

function setup(reducedMotion = false) {
  document.body.innerHTML = '<input id="i" /><button id="b"></button>';
  const input = document.getElementById('i') as HTMLInputElement;
  window.matchMedia = vi.fn().mockReturnValue({ matches: reducedMotion }) as unknown as typeof window.matchMedia;
  const stop = rotatePlaceholder(input, TEXTS, window);
  return { input, stop };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('rotatePlaceholder', () => {
  it('starts on the first text, then types out the next one', () => {
    const { input, stop } = setup();
    expect(input.placeholder).toBe(TEXTS[0]);

    vi.advanceTimersByTime(10_000);
    expect(TEXTS.some((text) => text.startsWith(input.placeholder.trim()))).toBe(true);
    vi.advanceTimersByTime(60_000);
    const seen = new Set<string>();
    for (let i = 0; i < 400; i++) {
      vi.advanceTimersByTime(50);
      seen.add(input.placeholder);
    }
    expect(seen.has(TEXTS[1])).toBe(true);
    stop();
  });

  it('holds still while the input has text', () => {
    const { input, stop } = setup();
    input.value = 'https://www.sinsa.com.ni/algo/p';
    vi.advanceTimersByTime(30_000);
    expect(input.placeholder).toBe(TEXTS[0]);
    stop();
  });

  it('swaps whole texts, without typing, under reduced motion', () => {
    const { input, stop } = setup(true);
    const seen = new Set<string>();
    for (let i = 0; i < 10; i++) {
      vi.advanceTimersByTime(3000);
      seen.add(input.placeholder);
    }
    expect([...seen].every((text) => TEXTS.includes(text))).toBe(true);
    expect(seen.size).toBe(2);
    stop();
  });
});
