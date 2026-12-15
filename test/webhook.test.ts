import { env, exports } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { sameSecret, sealTokens, sha256Hex } from "../src/store/crypto.ts";

const BASE = "https://stridebar.test";
const KEY = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=";
const call = (path: string, init: RequestInit = {}) => exports.default.fetch(new Request(`${BASE}${path}`, init));
const post = (event: unknown) =>
  call("/strava/webhook", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(event),
  });

let seq = 500;
async function athleteWithBar() {
  const res = await call("/pair", { method: "POST", headers: { "CF-Connecting-IP": `198.18.0.${seq % 250}` } });
  const { device_token } = (await res.json()) as { device_token: string };
  const athleteId = ++seq;
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO athletes (athlete_id, enc_tokens, expires_at, scope, firstname, created_at) VALUES (?1, ?2, ?3, 'read', 'T', 0)",
    ).bind(
      athleteId,
      await sealTokens({ access_token: "a", refresh_token: "r" }, athleteId, KEY),
      Date.now() + 3_600_000,
    ),
    env.DB.prepare("UPDATE devices SET athlete_id = ?1 WHERE device_hash = ?2").bind(
      athleteId,
      await sha256Hex(device_token),
    ),
    env.DB.prepare("INSERT INTO summaries (athlete_id, sport, json, expires_at) VALUES (?1, 'run', '{}', ?2)").bind(
      athleteId,
      Date.now() + 600_000,
    ),
  ]);
  return { athleteId, token: device_token };
}

/** A fake Strava answering the profile call with `status`; returns the paths it was asked for. */
function strava(status: number) {
  const seen: string[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    seen.push(url.pathname);
    if (url.pathname === "/api/v3/athlete") return new Response(status === 200 ? "{}" : "no", { status });
    return new Response("unexpected", { status: 404 });
  });
  return seen;
}

afterEach(() => vi.restoreAllMocks());

const count = async (sql: string, id: number) => (await env.DB.prepare(sql).bind(id).first<{ n: number }>())?.n;
/** Lets the work the Worker left for after its answer finish. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

describe("GET /strava/webhook", () => {
  it("echoes the challenge for the right verify token only", async () => {
    const ok = await call(
      "/strava/webhook?hub.mode=subscribe&hub.verify_token=test-verify-token&hub.challenge=15f7d1a91c1f40f8a748fd134752feb3",
    );
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ "hub.challenge": "15f7d1a91c1f40f8a748fd134752feb3" });

    for (const query of [
      "hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=x",
      "hub.mode=unsubscribe&hub.verify_token=test-verify-token&hub.challenge=x",
      "hub.mode=subscribe&hub.verify_token=test-verify-token",
    ]) {
      expect((await call(`/strava/webhook?${query}`)).status).toBe(403);
    }
  });

  it("compares secrets whatever their lengths", async () => {
    expect(await sameSecret("abc", "abc")).toBe(true);
    expect(await sameSecret("abc", "abd")).toBe(false);
    expect(await sameSecret("abc", "abcd")).toBe(false);
    expect(await sameSecret("", "x")).toBe(false);
  });
});

describe("POST /strava/webhook", () => {
  const event = (athleteId: number, extra: Record<string, unknown>) => ({
    aspect_type: "create",
    event_time: 1_764_000_000,
    object_id: 1_360_128_428,
    object_type: "activity",
    owner_id: athleteId,
    subscription_id: 120475,
    updates: {},
    ...extra,
  });

  it("drops the cached summaries when an activity is created, changed or deleted", async () => {
    for (const aspect of ["create", "update", "delete"]) {
      const { athleteId } = await athleteWithBar();
      const res = await post(event(athleteId, { aspect_type: aspect }));
      expect(res.status).toBe(200);
      await settle();
      expect(await count("SELECT COUNT(*) AS n FROM summaries WHERE athlete_id = ?1", athleteId)).toBe(0);
      expect(await count("SELECT COUNT(*) AS n FROM athletes WHERE athlete_id = ?1", athleteId)).toBe(1);
    }
  });

  it("also marks the cached plan stale when an activity changes", async () => {
    const { athleteId } = await athleteWithBar();
    await env.DB.prepare("INSERT INTO plans (athlete_id, json, etag, expires_at) VALUES (?1, '{}', 'e', ?2)")
      .bind(athleteId, Date.now() + 600_000)
      .run();
    expect((await post(event(athleteId, { aspect_type: "create" }))).status).toBe(200);
    await settle();
    const row = await env.DB.prepare("SELECT expires_at AS e FROM plans WHERE athlete_id = ?1")
      .bind(athleteId)
      .first<{ e: number }>();
    expect(row?.e).toBe(0);
  });

  const revocation = (athleteId: number) =>
    event(athleteId, {
      object_type: "athlete",
      object_id: athleteId,
      aspect_type: "update",
      updates: { authorized: "false" },
    });

  it("forgets an athlete who revoked the app once Strava refuses their token, and their bars get 401", async () => {
    const { athleteId, token } = await athleteWithBar();
    const seen = strava(401);
    expect((await post(revocation(athleteId))).status).toBe(200);
    await settle();
    expect(seen).toEqual(["/api/v3/athlete"]);
    expect(await count("SELECT COUNT(*) AS n FROM athletes WHERE athlete_id = ?1", athleteId)).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM devices WHERE athlete_id = ?1", athleteId)).toBe(0);
    expect((await call("/bar/summary", { headers: { Authorization: `Bearer ${token}` } })).status).toBe(401);
  });

  it("keeps an athlete when a revocation is forged: Strava still accepts their token", async () => {
    const { athleteId } = await athleteWithBar();
    strava(200);
    expect((await post(revocation(athleteId))).status).toBe(200);
    await settle();
    expect(await count("SELECT COUNT(*) AS n FROM athletes WHERE athlete_id = ?1", athleteId)).toBe(1);
    expect(await count("SELECT COUNT(*) AS n FROM devices WHERE athlete_id = ?1", athleteId)).toBe(1);
  });

  it("keeps an athlete when Strava cannot say, and asks Strava once per window however many events come", async () => {
    const { athleteId } = await athleteWithBar();
    const seen = strava(503);
    for (let i = 0; i < 3; i++) expect((await post(revocation(athleteId))).status).toBe(200);
    await settle();
    expect(seen).toEqual(["/api/v3/athlete"]);
    expect(await count("SELECT COUNT(*) AS n FROM athletes WHERE athlete_id = ?1", athleteId)).toBe(1);
  });

  it("does not ask Strava about an athlete it does not know", async () => {
    const seen = strava(401);
    expect((await post(revocation(987_654_321))).status).toBe(200);
    await settle();
    expect(seen).toEqual([]);
  });

  it("ignores another athlete update, an event of another subscription and garbage, with a 200 every time", async () => {
    const { athleteId } = await athleteWithBar();
    const keep = async (body: unknown) => {
      const res = await call("/strava/webhook", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: typeof body === "string" ? body : JSON.stringify(body),
      });
      expect(res.status).toBe(200);
      await settle();
      expect(await count("SELECT COUNT(*) AS n FROM athletes WHERE athlete_id = ?1", athleteId)).toBe(1);
    };
    await keep(event(athleteId, { object_type: "athlete", aspect_type: "update", updates: { title: "x" } }));
    await keep(event(athleteId, { object_type: "athlete", updates: { authorized: "false" }, subscription_id: 999 }));
    await keep(event(athleteId, { subscription_id: 999 }));
    expect(await count("SELECT COUNT(*) AS n FROM summaries WHERE athlete_id = ?1", athleteId)).toBe(1);
    await keep("not json");
    await keep({ object_type: "athlete" });
  });
});
