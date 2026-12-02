import type { DailyChanges, PriceMover, RunRow, RunsSummary, StoreSummary } from '../../src/types';

export type { DailyChanges, PriceMover, RunRow, RunsSummary, StoreSummary };

export interface Envelope<T> {
  data: T;
  generatedAt: string;
}

export interface ChangesData {
  daily: DailyChanges[];
  movers: PriceMover[];
}

export interface RunsData {
  summary: RunsSummary;
  runs: RunRow[];
}

export class ApiFailure extends Error {
  constructor(readonly status: number) {
    super(`API answered ${status}`);
  }
}

async function getJson<T>(path: string): Promise<T> {
  // Access may have ended the session; a redirect to its login is not an answer.
  const response = await fetch(path, { redirect: 'manual', credentials: 'same-origin' });
  if (!response.ok) throw new ApiFailure(response.status);
  return (await response.json()) as T;
}

export const api = {
  me: () => getJson<{ email: string }>('/api/me'),
  stores: () => getJson<Envelope<StoreSummary[]>>('/api/stores'),
  changes: (days: number) => getJson<Envelope<ChangesData>>(`/api/changes?days=${days}`),
  runs: () => getJson<Envelope<RunsData>>('/api/runs'),
};
