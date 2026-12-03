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
  /** The SKU's page at its store. */
  url: string;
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
  /**
   * Only when a store is picked: that store's job in the run, or null when the run had none
   * (an event slot that left the store out, or a slot with no store to collect).
   */
  storeJob?: GithubJob | null;
}

export interface GithubJob {
  state: GithubRunState;
  startedAt: string | null;
  completedAt: string | null;
  url: string;
}

export interface GithubRunsPage {
  configured: boolean;
  runs: GithubRun[];
  page: number;
  pageSize: number;
  total: number;
}

export interface SearchStats {
  days: number;
  /** One row per calendar day (Managua) and source: landing, extension or other. */
  daily: { day: string; source: string; searches: number }[];
  /** Searches by outcome: found, not_tracked, error. */
  outcomes: Record<string, number>;
  /** Most searched products: the SKU id or URL slug the API logged, and its name when the catalog knows it. */
  top: { storeKey: string; product: string; searches: number; name: string | null }[];
}

export interface VisitStats {
  days: number;
  daily: { day: string; pageViews: number; visits: number }[];
  countries: { name: string; pageViews: number }[];
  referers: { host: string; pageViews: number }[];
  /** 75th percentiles as Web Analytics reports them. */
  vitals: { lcp: number | null; inp: number | null; cls: number | null };
}

/** An analytics card's answer: its data, or why it has none. */
export type AnalyticsAnswer<T> = { configured: false } | { configured: true; error: string } | { configured: true; stats: T };
