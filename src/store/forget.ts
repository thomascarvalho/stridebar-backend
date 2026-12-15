// Forgetting an athlete for good: the app's access revoked on Strava, then every row about them deleted.

import type { Env } from "../env.ts";
import { type Revocation, revokeToken } from "../strava/oauth.ts";
import { openSecret, openTokens, sealSecret } from "./crypto.ts";
import { dropRevocation, duePendingRevocations, forgetAthlete, getAthlete, keepRevocation, retryLater } from "./db.ts";

/** A revocation Strava could not take is tried again by the cron for this long, then given up. */
export const REVOCATION_TTL_MS = 7 * 86_400_000;

/** Keeps a revocation for the cron, the refresh token sealed. Needs TOKEN_ENC_KEY: without it, nothing is kept. */
export async function queueRevocation(env: Env, athleteId: number, refreshToken: string, now: number): Promise<void> {
  if (!env.TOKEN_ENC_KEY) return;
  await keepRevocation(env.DB, athleteId, await sealSecret(refreshToken, athleteId, env.TOKEN_ENC_KEY), now);
}

/**
 * Revokes Stride Bar's access for an athlete; if Strava cannot be reached, keeps the revocation for
 * the cron, so the authorization does not hold one of the app's capped athlete slots for good.
 */
export async function revokeOrQueue(
  env: Env,
  athleteId: number,
  refreshToken: string,
  now: number,
): Promise<Revocation> {
  const { STRAVA_CLIENT_ID: clientId, STRAVA_CLIENT_SECRET: secret } = env;
  if (!clientId || !secret) return "unavailable";
  const result = await revokeToken(clientId, secret, refreshToken);
  if (result === "unavailable") {
    await queueRevocation(env, athleteId, refreshToken, now);
    console.info(`revoke: athlete ${athleteId}, kept for the cron`);
  }
  return result;
}

/** The cron's part: kept revocations tried again, 10 a run; done or refused ones go, and any older than 7 days. */
export async function retryRevocations(env: Env, now: number): Promise<void> {
  const { STRAVA_CLIENT_ID: clientId, STRAVA_CLIENT_SECRET: secret, TOKEN_ENC_KEY: key } = env;
  if (!clientId || !secret || !key) return;
  for (const row of await duePendingRevocations(env.DB, now - REVOCATION_TTL_MS)) {
    let result: Revocation;
    try {
      result = await revokeToken(clientId, secret, await openSecret(row.encToken, row.athleteId, key));
    } catch {
      console.error(`revoke: athlete ${row.athleteId}, kept token unreadable, dropped`);
      result = "refused";
    }
    if (result === "unavailable") await retryLater(env.DB, row.athleteId);
    else {
      await dropRevocation(env.DB, row.athleteId);
      console.info(`revoke: athlete ${row.athleteId}, kept revocation ${result}`);
    }
  }
}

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
      const result = await revokeOrQueue(env, athleteId, tokens.refresh_token, Date.now());
      console.info(`forget: athlete ${athleteId}, access ${result} on Strava`);
    } catch {
      console.error(`forget: athlete ${athleteId}, tokens unreadable`);
    }
  }
  await forgetAthlete(env.DB, athleteId);
}
