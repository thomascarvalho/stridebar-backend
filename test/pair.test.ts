import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { sha256Hex } from "../src/store/crypto.ts";
import { claimPairCode, cleanup } from "../src/store/db.ts";

const BASE = "https://stridebar.test";

function call(path: string, init: RequestInit = {}): Promise<Response> {
  return exports.default.fetch(new Request(`${BASE}${path}`, init));
}

async function pairBar(ip = "203.0.113.7") {
  const res = await call("/pair", { method: "POST", headers: { "CF-Connecting-IP": ip } });
  expect(res.status).toBe(200);
  return (await res.json()) as { pair_code: string; device_token: string; expires_in: number; poll_interval: number };
}

const status = (token: string) => call("/pair/status", { headers: { Authorization: `Bearer ${token}` } });

describe("POST /pair", () => {
  it("answers the contract's shape and stores only the token's hash", async () => {
    const body = await pairBar();
    expect(Object.keys(body).sort()).toEqual(["device_token", "expires_in", "pair_code", "poll_interval"]);
    expect(body.pair_code).toMatch(/^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/);
    expect(body.device_token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(body.expires_in).toBe(600);
    expect(body.poll_interval).toBe(5);

    const rows = await env.DB.prepare("SELECT device_hash FROM devices").all<{ device_hash: string }>();
    expect(rows.results.map((r) => r.device_hash)).toEqual([await sha256Hex(body.device_token)]);
    const dump = JSON.stringify((await env.DB.prepare("SELECT * FROM devices, pair_codes").all()).results);
    expect(dump).not.toContain(body.device_token);
  });

  it("allows 10 pairings an hour per IP, then answers 429", async () => {
    for (let i = 0; i < 10; i++) await pairBar("198.51.100.1");
    const res = await call("/pair", { method: "POST", headers: { "CF-Connecting-IP": "198.51.100.1" } });
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: "rate_limited" });
    await pairBar("198.51.100.2");
  });

  it("never hands out a code another bar is still showing, but takes back an expired one", async () => {
    const now = Date.now();
    expect(await claimPairCode(env.DB, "AAAAAA", "one", now)).toBe(true);
    expect(await claimPairCode(env.DB, "AAAAAA", "two", now + 1000)).toBe(false);
    expect(await claimPairCode(env.DB, "AAAAAA", "two", now + 10 * 60_000)).toBe(true);
  });
});

describe("GET /pair/status", () => {
  it("is pending while the code is live, expired after", async () => {
    const { device_token, pair_code } = await pairBar();
    expect(await (await status(device_token)).json()).toEqual({ status: "pending" });

    await env.DB.prepare("UPDATE pair_codes SET expires_at = 0 WHERE code = ?1").bind(pair_code).run();
    expect(await (await status(device_token)).json()).toEqual({ status: "expired" });
  });

  it("is linked, with the first name, once an athlete is attached", async () => {
    const { device_token } = await pairBar();
    const hash = await sha256Hex(device_token);
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO athletes (athlete_id, enc_tokens, expires_at, scope, firstname, created_at) VALUES (42, 'x', 0, 'read', 'Thomas', 0)",
      ),
      env.DB.prepare("UPDATE devices SET athlete_id = 42 WHERE device_hash = ?1").bind(hash),
    ]);
    expect(await (await status(device_token)).json()).toEqual({ status: "linked", firstname: "Thomas" });
  });

  it("answers 401 without a token, with a malformed one, or for an unknown device", async () => {
    expect((await call("/pair/status")).status).toBe(401);
    expect((await call("/pair/status", { headers: { Authorization: "Bearer nope" } })).status).toBe(401);
    expect((await status("A".repeat(43))).status).toBe(401);
  });
});

describe("cleanup", () => {
  it("deletes expired codes and counters, keeps live ones", async () => {
    const now = Date.now();
    await claimPairCode(env.DB, "BBBBBB", "x", now - 20 * 60_000);
    await claimPairCode(env.DB, "CCCCCC", "y", now);
    await cleanup(env.DB, now);
    const codes = await env.DB.prepare("SELECT code FROM pair_codes WHERE code IN ('BBBBBB','CCCCCC')").all<{
      code: string;
    }>();
    expect(codes.results.map((r) => r.code)).toEqual(["CCCCCC"]);
  });
});
