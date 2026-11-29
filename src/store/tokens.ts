// The athlete's access token, refreshed when it is about to expire: for the summary and for the webhook.

import type { Env } from "../env.ts";
import { isFailure, REFRESH_MARGIN_MS, refreshTokens, type StravaFailure } from "../strava/client.ts";
import { openTokens, sealTokens } from "./crypto.ts";
import { getAthlete, updateTokens } from "./db.ts";

/** An access token that is good for a few more minutes, refreshed (and stored) if needed. */
export async function accessToken(env: Env, athleteId: number, now: number): Promise<string | StravaFailure> {
  const { STRAVA_CLIENT_ID: clientId, STRAVA_CLIENT_SECRET: secret, TOKEN_ENC_KEY: key } = env;
  if (!clientId || !secret || !key) return { type: "failed", status: 0 };

  const athlete = await getAthlete(env.DB, athleteId);
  if (athlete === null) return { type: "revoked" };
  const tokens = await openTokens(athlete.encTokens, athleteId, key);
  if (athlete.expiresAt - now > REFRESH_MARGIN_MS) return tokens.access_token;

  const refreshed = await refreshTokens(clientId, secret, tokens.refresh_token);
  if (isFailure(refreshed)) {
    if (refreshed.type !== "revoked") return refreshed;
    // Another request may have refreshed first, which made this refresh token stale.
    const again = await getAthlete(env.DB, athleteId);
    if (again !== null && again.version !== athlete.version)
      return (await openTokens(again.encTokens, athleteId, key)).access_token;
    return refreshed;
  }

  const sealed = await sealTokens(
    { access_token: refreshed.accessToken, refresh_token: refreshed.refreshToken },
    athleteId,
    key,
  );
  if (!(await updateTokens(env.DB, athleteId, athlete.version, sealed, refreshed.expiresAt))) {
    // Someone else stored newer tokens meanwhile; ours are valid too, but theirs are the ones kept.
    const winner = await getAthlete(env.DB, athleteId);
    if (winner !== null) return (await openTokens(winner.encTokens, athleteId, key)).access_token;
  }
  return refreshed.accessToken;
}
