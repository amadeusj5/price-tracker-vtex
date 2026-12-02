// Shapes of the /api answers, shared with the page (web/src/api.ts). No runtime imports here.

export type RunStatus = 'running' | 'success' | 'partial' | 'failed';

export interface StoreSummary {
  key: string;
  name: string;
  productsActive: number;
  skusActive: number;
  productsNew7d: number;
  priceDrops7d: number;
  priceRises7d: number;
  skusStale: number;
  lastRun: { status: RunStatus; startedAt: string; finishedAt: string | null } | null;
}

export interface DailyChanges {
  day: string;
  drops: number;
  rises: number;
}

export interface PriceMover {
  storeKey: string;
  skuName: string;
  previousPrice: number;
  price: number;
  /** (price − previous) / previous, as a fraction. */
  change: number;
  observedAt: string;
}

export interface RunRow {
  id: number;
  storeKey: string;
  status: RunStatus;
  startedAt: string;
  finishedAt: string | null;
  categoriesOk: number;
  categoriesFail: number;
  productsSeen: number;
  skusSeen: number;
  eventsWritten: number;
  errorCount: number;
}

export interface RunsSummary {
  finished7d: number;
  successful7d: number;
  averageDurationSeconds7d: number | null;
}

export interface RunsPage {
  summary: RunsSummary;
  runs: RunRow[];
  page: number;
  pageSize: number;
  total: number;
}

export interface ScheduledEvent {
  name: string;
  /** First calendar day the event slots collect for it (its start minus the lead days). */
  windowStart: string;
  start: string;
  end: string;
}

export interface CollectSchedule {
  /** The next run that collects something, and which stores it collects. */
  next: { at: string; kind: 'regular' | 'event'; stores: string[] };
  regularCron: string;
  eventCron: string;
  activeEvent: ScheduledEvent | null;
  upcomingEvent: ScheduledEvent | null;
}

export type GithubRunState = 'queued' | 'in_progress' | 'success' | 'failure' | 'cancelled' | 'other';

export interface GithubRun {
  id: number;
  number: number;
  state: GithubRunState;
  /** How it started: the Worker's cron dispatch, or by hand from GitHub. */
  trigger: 'dispatch' | 'manual' | 'other';
  createdAt: string;
  updatedAt: string;
  url: string;
}

export interface GithubRunsPage {
  configured: boolean;
  runs: GithubRun[];
  page: number;
  pageSize: number;
  total: number;
}
