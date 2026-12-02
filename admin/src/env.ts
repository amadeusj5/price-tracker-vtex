export interface Env {
  ASSETS: Fetcher;
  /** <team>.cloudflareaccess.com of the Zero Trust organization (a Worker secret). */
  ACCESS_TEAM_DOMAIN?: string;
  /** Application Audience (AUD) tag of the Access application that protects this Worker (a Worker secret). */
  ACCESS_AUD?: string;
}
