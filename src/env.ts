/** The Worker's bindings: wrangler.jsonc for DB and vars, `wrangler secret put` for the secrets. */
export interface Env {
  DB: D1Database;
  /** The public address of the Worker, without a trailing slash. */
  BASE_URL: string;
  STRAVA_CLIENT_ID?: string;
  STRAVA_CLIENT_SECRET?: string;
  STRAVA_WEBHOOK_VERIFY_TOKEN?: string;
  /** AES-GCM 256-bit key, base64. */
  TOKEN_ENC_KEY?: string;
}
