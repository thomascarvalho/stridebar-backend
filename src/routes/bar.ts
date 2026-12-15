// What the bar asks for once it is paired: its summary, and to be unlinked.

import { Hono } from "hono";
import type { Env } from "../env.ts";
import { currentPlan } from "../runna/feed.ts";
import { activitiesAfter, activitiesBefore, isFailure, type StravaFailure } from "../strava/client.ts";
import {
  athleteOffset,
  buildSummary,
  counts,
  type Sport,
  SPORTS,
  type StravaActivity,
  windowStart,
} from "../strava/summary.ts";
import { cachedSummary, deleteDevice, deviceLink, forgetAthlete, storeSummary, touchDevice } from "../store/db.ts";
import { revokeAndForget } from "../store/forget.ts";
import { accessToken } from "../store/tokens.ts";
import { bearerHash } from "./pair.ts";

/** A summary is served from the cache this long; the webhook drops it sooner when an activity changes. */
export const SUMMARY_TTL_MS = 15 * 60_000;
const DAY_MS = 86_400_000;

export const bar = new Hono<{ Bindings: Env }>();

/** The summary from Strava, and the Runna plan beside it. */
async function fromStrava(env: Env, athleteId: number, sport: Sport, now: number): Promise<string | StravaFailure> {
  // Runna is asked while Strava answers: a slow feed does not add up to Strava's time. It never
  // throws, and it is awaited before any return, so it is done before a revoked athlete is forgotten.
  const planned = currentPlan(env, athleteId, now);
  const activities = await stravaActivities(env, athleteId, sport, now);
  const plan = await planned;
  if (isFailure(activities)) return activities;
  return JSON.stringify({ ...buildSummary(activities, sport, now, athleteOffset(activities)), plan });
}

/**
 * Every activity since the start of the 12-week trend or of this year, whichever comes first (with
 * two days' margin for time zones), plus older ones if none of them is of the sport.
 */
async function stravaActivities(
  env: Env,
  athleteId: number,
  sport: Sport,
  now: number,
): Promise<StravaActivity[] | StravaFailure> {
  const token = await accessToken(env, athleteId, now);
  if (typeof token !== "string") return token;

  // UTC's today: the athlete's may be a day off, hence two days' margin.
  const from = windowStart(Math.floor(now / DAY_MS)) - 2;
  const recent = await activitiesAfter(token, from * 86_400);
  if (isFailure(recent)) return recent;

  let all: StravaActivity[] = recent;
  if (!recent.some((a) => counts(a, sport))) {
    const older = await activitiesBefore(token, from * 86_400);
    if (isFailure(older)) return older;
    all = [...recent, ...older];
  }
  return all;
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
