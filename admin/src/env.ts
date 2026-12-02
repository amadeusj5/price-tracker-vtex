export interface Env {
  ASSETS: Fetcher;
  /** Same Hyperdrive configuration as the API, with the read-only worker_ro role. */
  HYPERDRIVE: Hyperdrive;
  /** <team>.cloudflareaccess.com of the Zero Trust organization (a Worker secret). */
  ACCESS_TEAM_DOMAIN?: string;
  /** Application Audience (AUD) tag of the Access application that protects this Worker (a Worker secret). */
  ACCESS_AUD?: string;
  /** owner/name of the repository and the collector workflow, as in the API Worker. */
  GITHUB_REPO?: string;
  COLLECT_WORKFLOW?: string;
  /** Fine-grained token with Actions read on that repository (a Worker secret); without it the GitHub card says so. */
  GITHUB_TOKEN?: string;
}
