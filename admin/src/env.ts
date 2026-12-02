export interface Env {
  ASSETS: Fetcher;
  /** Same Hyperdrive configuration as the API, with the read-only worker_ro role. */
  HYPERDRIVE: Hyperdrive;
  /** <team>.cloudflareaccess.com of the Zero Trust organization (a Worker secret). */
  ACCESS_TEAM_DOMAIN?: string;
  /** Application Audience (AUD) tag of the Access application that protects this Worker (a Worker secret). */
  ACCESS_AUD?: string;
}
