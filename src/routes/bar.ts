// What the bar asks for once it is paired: its summary, and to be unlinked.

import { Hono } from "hono";
import type { Env } from "../env.ts";
import {
  activitiesAfter,
  activitiesBefore,
  isFailure,
  REFRESH_MARGIN_MS,
  refreshTokens,
  type StravaFailure,
} from "../strava/client.ts";
import {
  athleteOffset,
  buildSummary,
  counts,
  mondayOf,
  type Sport,
  SPORTS,
  type StravaActivity,
  yearStartOf,
} from "../strava/summary.ts";
import { openTokens, sealTokens } from "../store/crypto.ts";
import {
  cachedSummary,
  deleteDevice,
  deviceLink,
  forgetAthlete,
  getAthlete,
  storeSummary,
  touchDevice,
  updateTokens,
} from "../store/db.ts";
import { revokeAndForget } from "../store/forget.ts";
import { bearerHash } from "./pair.ts";

/** A summary is served from the cache this long; the webhook drops it sooner when an activity changes. */
export const SUMMARY_TTL_MS = 15 * 60_000;
const DAY_MS = 86_400_000;

export const bar = new Hono<{ Bindings: Env }>();

/** An access token that is good for a few more minutes, refreshed (and stored) if needed. */
async function accessToken(env: Env, athleteId: number, now: number): Promise<string | StravaFailure> {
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

/**
 * The summary from Strava: every activity since the start of this week or this year, whichever
 * comes first (with two days' margin for time zones), plus older ones if there is no last
 * activity of the sport this year.
 */
async function fromStrava(env: Env, athleteId: number, sport: Sport, now: number): Promise<string | StravaFailure> {
  const token = await accessToken(env, athleteId, now);
  if (typeof token !== "string") return token;

  const today = Math.floor(now / DAY_MS);
  const january = yearStartOf(today);
  const from = Math.min(mondayOf(today), january) - 2;
  const recent = await activitiesAfter(token, from * 86_400);
  if (isFailure(recent)) return recent;

  let all: StravaActivity[] = recent;
  if (!recent.some((a) => counts(a, sport))) {
    const older = await activitiesBefore(token, from * 86_400);
    if (isFailure(older)) return older;
    all = [...recent, ...older];
  }
  return JSON.stringify(buildSummary(all, sport, now, athleteOffset(all)));
}

bar.get("/bar/summary", async (c) => {
  const now = Date.now();
  c.header("Cache-Control", "no-store");
  const hash = await bearerHash(c.req.header("Authorization"));
  const device = hash === null ? null : await deviceLink(c.env.DB, hash);
  if (hash === null || device === null) return c.json({ error: "unauthorized" }, 401);
  if (device.athleteId === null) return c.json({ error: "not_linked" }, 409);

  const asked = c.req.query("sport") ?? "run";
  if (!(SPORTS as readonly string[]).includes(asked)) return c.json({ error: "bad_sport" }, 400);
  const sport = asked as Sport;
  const athleteId = device.athleteId;
  c.executionCtx.waitUntil(touchDevice(c.env.DB, hash, now));

  const cached = await cachedSummary(c.env.DB, athleteId, sport);
  const send = (json: string) => c.body(json, 200, { "Content-Type": "application/json" });
  if (cached !== null && cached.expiresAt > now) return send(cached.json);

  const fresh = await fromStrava(c.env, athleteId, sport, now);
  if (typeof fresh === "string") {
    c.executionCtx.waitUntil(storeSummary(c.env.DB, athleteId, sport, fresh, now + SUMMARY_TTL_MS));
    return send(fresh);
  }
  if (fresh.type === "revoked") {
    console.info(`summary: athlete ${athleteId} revoked, forgotten`);
    await forgetAthlete(c.env.DB, athleteId);
    return c.json({ error: "unauthorized" }, 401);
  }
  console.info(
    `summary: athlete ${athleteId}, Strava ${fresh.type === "rate_limited" ? "rate limited" : `failed (HTTP ${fresh.status})`}`,
  );
  // Strava down or rate limited: the last summary, however old, rather than nothing.
  if (cached !== null) return send(cached.json);
  return c.json({ error: "strava_unavailable" }, 503);
});

/**
 * Unlinks the bar: it is deleted. If it was the athlete's last bar, the app's access is revoked
 * on Strava and the athlete forgotten. 401 for a bar the backend does not know (any more).
 */
bar.delete("/bar/device", async (c) => {
  const hash = await bearerHash(c.req.header("Authorization"));
  const deleted = hash === null ? null : await deleteDevice(c.env.DB, hash);
  if (deleted === null) return c.json({ error: "unauthorized" }, 401);

  if (deleted.athleteId !== null) {
    console.info(`unlink: a bar of athlete ${deleted.athleteId}, ${deleted.remaining} left`);
    if (deleted.remaining === 0) await revokeAndForget(c.env, deleted.athleteId);
  }
  return c.body(null, 204);
});
