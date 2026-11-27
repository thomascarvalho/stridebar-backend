// The bar's side of pairing: POST /pair and GET /pair/status. The response shapes are part of the
// fixed contract with the bar app.

import { Hono } from "hono";
import type { Env } from "../env.ts";
import { deviceToken, pairCode, sha256Hex } from "../store/crypto.ts";
import { claimPairCode, createDevice, deviceStatus, hit, PAIR_TTL_MS } from "../store/db.ts";

/** POST /pair calls allowed per IP and per hour. */
export const PAIR_LIMIT_PER_HOUR = 10;
/** How often the bar should ask for the status, in seconds. */
export const POLL_INTERVAL_S = 5;
/** Codes drawn before giving up: with 31^6 codes, a second draw is already rare. */
const CODE_ATTEMPTS = 5;

const HOUR_MS = 3_600_000;

/** The device hash from `Authorization: Bearer <device_token>`, or null. */
export async function bearerHash(header: string | undefined): Promise<string | null> {
  const match = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(header ?? "");
  return match?.[1] ? sha256Hex(match[1]) : null;
}

export const pair = new Hono<{ Bindings: Env }>();

pair.post("/pair", async (c) => {
  const now = Date.now();
  const ip = c.req.header("CF-Connecting-IP") ?? "unknown";
  const hour = Math.floor(now / HOUR_MS);
  const count = await hit(c.env.DB, `pair:${ip}:${hour}`, (hour + 1) * HOUR_MS);
  if (count > PAIR_LIMIT_PER_HOUR) return c.json({ error: "rate_limited" }, 429);

  const token = deviceToken();
  const hash = await sha256Hex(token);
  await createDevice(c.env.DB, hash, now);

  for (let attempt = 0; attempt < CODE_ATTEMPTS; attempt++) {
    const code = pairCode();
    if (await claimPairCode(c.env.DB, code, hash, now)) {
      c.header("Cache-Control", "no-store");
      return c.json({
        pair_code: code,
        device_token: token,
        expires_in: PAIR_TTL_MS / 1000,
        poll_interval: POLL_INTERVAL_S,
      });
    }
  }
  console.error("pair: no free code after several draws");
  return c.json({ error: "unavailable" }, 503);
});

pair.get("/pair/status", async (c) => {
  const hash = await bearerHash(c.req.header("Authorization"));
  const status = hash === null ? null : await deviceStatus(c.env.DB, hash);
  if (status === null) return c.json({ error: "unauthorized" }, 401);

  c.header("Cache-Control", "no-store");
  if (status.athleteId !== null) return c.json({ status: "linked", firstname: status.firstname ?? "" });
  if (status.codeExpiresAt !== null && status.codeExpiresAt > Date.now()) return c.json({ status: "pending" });
  return c.json({ status: "expired" });
});
