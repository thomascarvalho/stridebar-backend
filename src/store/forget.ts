// Forgetting an athlete for good: the app's access revoked on Strava, then every row about them deleted.

import type { Env } from "../env.ts";
import { revokeToken } from "../strava/oauth.ts";
import { openTokens } from "./crypto.ts";
import { forgetAthlete, getAthlete } from "./db.ts";

/**
 * Revokes the athlete's tokens on Strava and deletes their data. The data goes even if Strava
 * cannot be reached: the person asked for it, and they can still revoke Stride Bar in their
 * Strava settings.
 */
export async function revokeAndForget(env: Env, athleteId: number): Promise<void> {
  const athlete = await getAthlete(env.DB, athleteId);
  const { STRAVA_CLIENT_ID: clientId, STRAVA_CLIENT_SECRET: secret, TOKEN_ENC_KEY: key } = env;
  if (athlete !== null && clientId && secret && key) {
    try {
      const tokens = await openTokens(athlete.encTokens, athleteId, key);
      const revoked = await revokeToken(clientId, secret, tokens.refresh_token);
      console.info(`forget: athlete ${athleteId}, access ${revoked ? "revoked" : "not revoked"} on Strava`);
    } catch {
      console.error(`forget: athlete ${athleteId}, tokens unreadable`);
    }
  }
  await forgetAthlete(env.DB, athleteId);
}
