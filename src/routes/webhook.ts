// Strava's webhook: it checks the address once when the subscription is created, then posts an
// event for every activity created, changed or deleted, and when an athlete revokes the app.
// https://developers.strava.com/docs/webhooks/

import { Hono } from "hono";
import type { Env } from "../env.ts";
import { sameSecret } from "../store/crypto.ts";
import { dropSummaries, forgetAthlete } from "../store/db.ts";

export const webhook = new Hono<{ Bindings: Env }>();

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
    console.info(`webhook: athlete ${athleteId} revoked the app, forgotten`);
    c.executionCtx.waitUntil(forgetAthlete(c.env.DB, athleteId));
  } else if (event.object_type === "activity") {
    c.executionCtx.waitUntil(dropSummaries(c.env.DB, athleteId));
  }
  return ok();
});
