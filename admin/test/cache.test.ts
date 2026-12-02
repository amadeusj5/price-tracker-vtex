import { beforeEach, describe, expect, it } from 'vitest';
import { cached, CACHE_TTL_MS, clearCache } from '../src/cache';

describe('cached', () => {
  beforeEach(() => clearCache());

  it('reuses an answer younger than the TTL and keeps its time', async () => {
    let calls = 0;
    const produce = async () => ++calls;
    expect(await cached('k', produce, 1000)).toEqual({ value: 1, storedAt: 1000 });
    expect(await cached('k', produce, 1000 + CACHE_TTL_MS - 1)).toEqual({ value: 1, storedAt: 1000 });
    expect(calls).toBe(1);
  });

  it('produces a new answer once the TTL has passed, and per key', async () => {
    let calls = 0;
    const produce = async () => ++calls;
    await cached('k', produce, 0);
    expect((await cached('k', produce, CACHE_TTL_MS)).value).toBe(2);
    expect((await cached('other', produce, CACHE_TTL_MS)).value).toBe(3);
  });

  it('does not keep an answer the caller rejects', async () => {
    await cached('k', async () => 'error', 0, (value) => value !== 'error');
    expect((await cached('k', async () => 'ok', 1)).value).toBe('ok');
  });

  it('does not keep a failed answer', async () => {
    await expect(cached('k', async () => { throw new Error('down'); }, 0)).rejects.toThrow('down');
    expect((await cached('k', async () => 'ok', 1)).value).toBe('ok');
  });
});
