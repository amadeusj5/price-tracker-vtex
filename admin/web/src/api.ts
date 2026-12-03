import type { AnalyticsAnswer, SearchStats, VisitStats, CollectSchedule, DailyChanges, GithubRun, GithubRunsPage, PriceMover, RunRow, RunsPage, RunsSummary, StoreSummary } from '../../src/types';

export type { AnalyticsAnswer, SearchStats, VisitStats, CollectSchedule, DailyChanges, GithubRun, GithubRunsPage, PriceMover, RunRow, RunsPage, RunsSummary, StoreSummary };

export interface Envelope<T> {
  data: T;
  generatedAt: string;
}

export interface ChangesData {
  daily: DailyChanges[];
  movers: PriceMover[];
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

/** `path?name=value…`, leaving out the values that are null. */
function withQuery(path: string, params: Record<string, string | number | null>): string {
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(params)) if (value !== null) query.set(name, String(value));
  const text = query.toString();
  return text ? `${path}?${text}` : path;
}

export const api = {
  me: () => getJson<{ email: string }>('/api/me'),
  stores: () => getJson<Envelope<StoreSummary[]>>('/api/stores'),
  changes: (days: number, store: string | null) => getJson<Envelope<ChangesData>>(withQuery('/api/changes', { days, store })),
  runs: (page: number, store: string | null) => getJson<Envelope<RunsPage>>(withQuery('/api/runs', { page, store })),
  githubRuns: (page: number, store: string | null) => getJson<Envelope<GithubRunsPage>>(withQuery('/api/github-runs', { page, store })),
  searches: (store: string | null) => getJson<Envelope<AnalyticsAnswer<SearchStats>>>(withQuery('/api/searches', { store })),
  visits: () => getJson<Envelope<AnalyticsAnswer<VisitStats>>>('/api/visits'),
  schedule: () => getJson<Envelope<CollectSchedule>>('/api/schedule'),
};
