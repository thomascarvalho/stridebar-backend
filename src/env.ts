/** The Worker's bindings: wrangler.jsonc for DB and vars, `wrangler secret put` for the secrets. */
export interface Env {
  DB: D1Database;
  /** The public address of the Worker, without a trailing slash. */
  BASE_URL: string;
  STRAVA_CLIENT_ID?: string;
  STRAVA_CLIENT_SECRET?: string;
  /** Chosen by us, sent by Strava when it checks the webhook's address. */
  STRAVA_WEBHOOK_VERIFY_TOKEN?: string;
  /** The id `pnpm webhook create` prints. Once set, events from any other subscription are dropped. */
  STRAVA_WEBHOOK_SUBSCRIPTION_ID?: string;
  /** AES-GCM 256-bit key, base64. */
  TOKEN_ENC_KEY?: string;
}
