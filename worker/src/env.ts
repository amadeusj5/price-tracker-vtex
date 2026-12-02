export interface Env {
  HYPERDRIVE: Hyperdrive;
  /** Analytics Engine dataset for search counts (usage.ts); absent in tests. */
  SEARCHES?: AnalyticsEngineDataset;
  /** The landing's origin, to tell its searches from the extension's. */
  LANDING_ORIGIN?: string;
  /** owner/name of the repository whose collect workflow the cron triggers start. */
  GITHUB_REPO?: string;
  COLLECT_WORKFLOW?: string;
  /** Fine-grained token with Actions read and write on that repository only (a Worker secret). */
  GITHUB_DISPATCH_TOKEN?: string;
}
