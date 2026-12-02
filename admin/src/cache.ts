// Per-isolate memory cache: the Cache API does nothing on workers.dev, and these answers are private
// anyway. A short life keeps reloads from waking Neon while the data stays close to live.
export const CACHE_TTL_MS = 5 * 60 * 1000;

interface Entry {
  storedAt: number;
  value: unknown;
}

const entries = new Map<string, Entry>();

export function clearCache(): void {
  entries.clear();
}

/** `keep` decides whether an answer is worth reusing; an analytics error is not, so the next load tries again. */
export async function cached<T>(
  key: string,
  produce: () => Promise<T>,
  now: number = Date.now(),
  keep: (value: T) => boolean = () => true,
): Promise<{ value: T; storedAt: number }> {
  const entry = entries.get(key);
  if (entry && now - entry.storedAt < CACHE_TTL_MS) return { value: entry.value as T, storedAt: entry.storedAt };
  const value = await produce();
  if (keep(value)) entries.set(key, { storedAt: now, value });
  return { value, storedAt: now };
}
