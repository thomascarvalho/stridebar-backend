// Strava's webhook: it checks the address once when the subscription is created, then posts an
// event for every activity created, changed or deleted, and when an athlete revokes the app.
// https://developers.strava.com/docs/webhooks/

import { Hono } from "hono";
import type { Env } from "../env.ts";
import { isFailure, stillAuthorized } from "../strava/client.ts";
import { sameSecret } from "../store/crypto.ts";
import { dropSummaries, expirePlanCache, forgetAthlete, getAthlete, hit } from "../store/db.ts";
import { accessToken } from "../store/tokens.ts";

export const webhook = new Hono<{ Bindings: Env }>();

/** One check with Strava per athlete in this window, however many revocation events arrive. */
export const REVOKE_CHECK_WINDOW_MS = 15 * 60_000;

/**
 * Strava does not sign its events, and athlete ids are public: anyone could post a revocation for
 * someone else. So the event is only a hint. The athlete is forgotten once Strava itself refuses
 * their token. If Strava cannot say (down, rate-limited), they are kept: a real revocation then
 * shows up at the next summary, whose 401 forgets them all the same.
 */
export async function forgetIfRevoked(env: Env, athleteId: number, now: number): Promise<void> {
  if ((await getAthlete(env.DB, athleteId)) === null) return;
  const window = Math.floor(now / REVOKE_CHECK_WINDOW_MS);
  if ((await hit(env.DB, `revoke-check:${athleteId}:${window}`, (window + 1) * REVOKE_CHECK_WINDOW_MS)) > 1) {
    console.info(`webhook: athlete ${athleteId} already checked in this window, kept`);
    return;
  }

  const token = await accessToken(env, athleteId, now);
  const verdict = isFailure(token) ? token : await stillAuthorized(token);
  if (verdict === true) {
    console.info(`webhook: athlete ${athleteId} still authorized on Strava, event ignored`);
  } else if (verdict.type === "revoked") {
    console.info(`webhook: athlete ${athleteId} revoked the app, forgotten`);
    await forgetAthlete(env.DB, athleteId);
  } else {
    console.info(`webhook: athlete ${athleteId} not checked (${verdict.type}), kept`);
  }
}

/** The subscription check: echo the challenge if the verify token is ours. */
webhook.get("/strava/webhook", async (c) => {
  const expected = c.env.STRAVA_WEBHOOK_VERIFY_TOKEN;
  const mode = c.req.query("hub.mode");
  const token = c.req.query("hub.verify_token") ?? "";
  const challenge = c.req.query("hub.challenge");
  if (!expected || mode !== "subscribe" || challenge === undefined || !(await sameSecret(token, expected))) {
    return c.json({ error: "forbidden" }, 403);
  }
  return c.json({ "hub.challenge": challenge });
});

interface StravaEvent {
  object_type?: unknown;
  aspect_type?: unknown;
  owner_id?: unknown;
  subscription_id?: unknown;
  updates?: { authorized?: unknown };
}

/**
 * An event. Strava wants a 200 within two seconds, or retries up to three times: the answer goes
 * out at once and the database work finishes after it. Anything unexpected still gets its 200, so
 * Strava does not retry what will never work.
 */
webhook.post("/strava/webhook", async (c) => {
  const event = (await c.req.json().catch(() => null)) as StravaEvent | null;
  const ok = () => c.json({ ok: true });
  if (event === null || typeof event.owner_id !== "number") return ok();

  // Strava does not sign its events: once the subscription id is known, others are dropped.
  const subscription = c.env.STRAVA_WEBHOOK_SUBSCRIPTION_ID;
  if (subscription && String(event.subscription_id) !== subscription) {
    console.info("webhook: event for another subscription, dropped");
    return ok();
  }

  const athleteId = event.owner_id;
  if (event.object_type === "athlete" && event.updates?.authorized === "false") {
    c.executionCtx.waitUntil(
      forgetIfRevoked(c.env, athleteId, Date.now()).catch(() =>
        console.error(`webhook: athlete ${athleteId}, revocation not checked`),
      ),
    );
  } else if (event.object_type === "activity") {
    c.executionCtx.waitUntil(Promise.all([dropSummaries(c.env.DB, athleteId), expirePlanCache(c.env.DB, athleteId)]));
  }
  return ok();
});
