export interface Env {
  HYPERDRIVE: Hyperdrive;
  /** Analytics Engine dataset for search counts (usage.ts); absent in tests. */
  SEARCHES?: AnalyticsEngineDataset;
  /** The landing's origin, to tell its searches from the extension's. */
  LANDING_ORIGIN?: string;
}
