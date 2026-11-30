import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { watchUrl } from '../src/content/navigation';

let href = 'https://ni.siman.com/frag-happy-w-100ml-421786/p';
const readHref = () => href;

beforeEach(() => {
  vi.useFakeTimers();
  href = 'https://ni.siman.com/frag-happy-w-100ml-421786/p';
});

afterEach(() => {
  vi.useRealTimers();
});

describe('watchUrl', () => {
  it('reports the current URL right away', () => {
    const onChange = vi.fn();
    const stop = watchUrl(onChange, { readHref });
    expect(onChange).toHaveBeenCalledWith(href);
    stop();
  });

  it('reports a SPA change within poll interval plus debounce', () => {
    const onChange = vi.fn();
    const stop = watchUrl(onChange, { readHref, intervalMs: 250, debounceMs: 300 });
    href = 'https://ni.siman.com/frag-happy-w-100ml-421786/p?skuId=2003926';
    vi.advanceTimersByTime(250 + 300);
    expect(onChange).toHaveBeenLastCalledWith(href);
    expect(onChange).toHaveBeenCalledTimes(2);
    stop();
  });

  it('collapses a burst of changes into one call with the final URL', () => {
    const onChange = vi.fn();
    const stop = watchUrl(onChange, { readHref, intervalMs: 100, debounceMs: 300 });
    href = 'https://ni.siman.com/a/p';
    vi.advanceTimersByTime(100);
    href = 'https://ni.siman.com/b/p';
    vi.advanceTimersByTime(100);
    href = 'https://ni.siman.com/c/p';
    vi.advanceTimersByTime(100 + 300);
    expect(onChange.mock.calls.map(([url]) => url)).toEqual([
      'https://ni.siman.com/frag-happy-w-100ml-421786/p',
      'https://ni.siman.com/c/p',
    ]);
    stop();
  });

  it('stays quiet while the URL does not change', () => {
    const onChange = vi.fn();
    const stop = watchUrl(onChange, { readHref });
    vi.advanceTimersByTime(10_000);
    expect(onChange).toHaveBeenCalledTimes(1);
    stop();
  });

  it('stops polling when stopped', () => {
    const onChange = vi.fn();
    const stop = watchUrl(onChange, { readHref });
    stop();
    href = 'https://ni.siman.com/otro/p';
    vi.advanceTimersByTime(5_000);
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});
