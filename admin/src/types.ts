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
