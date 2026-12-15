import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { currentPlan, MAX_FEED_BYTES, PLAN_TTL_MS } from "../src/runna/feed.ts";
import { sealSecret } from "../src/store/crypto.ts";
import { getPlanCache } from "../src/store/db.ts";
import fixture from "./fixtures/runna.ics?raw";

const KEY = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=";
const FEED = "https://cal.runna.com/0123456789abcdef0123456789abcdef.ics";
const NOW = Date.parse("2026-12-15T10:00:00Z");

let seq = 9000;
async function athleteWithRunna() {
  const id = ++seq;
  await env.DB.prepare(
    "INSERT INTO athletes (athlete_id, enc_tokens, expires_at, scope, firstname, created_at, enc_runna_url) VALUES (?1, 'x', 0, 'read', 'T', 0, ?2)",
  )
    .bind(id, await sealSecret(FEED, id, KEY))
    .run();
  return id;
}

function runna(answer: (req: Headers) => Response | Promise<Response>) {
  const calls: Headers[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname !== "cal.runna.com") return new Response("unexpected", { status: 404 });
    const headers = new Headers(init?.headers);
    calls.push(headers);
    return answer(headers);
  });
  return calls;
}
const ok = () => new Response(fixture, { headers: { ETag: '"v1"' } });

afterEach(() => vi.restoreAllMocks());

describe("currentPlan", () => {
  it("is null without a URL and makes no request", async () => {
    const calls = runna(ok);
    await env.DB.prepare(
      "INSERT INTO athletes (athlete_id, enc_tokens, expires_at, scope, firstname, created_at) VALUES (9999, 'x', 0, 'read', 'T', 0)",
    ).run();
    expect(await currentPlan(env, 9999, NOW)).toBeNull();
    expect(calls).toHaveLength(0);
  });

  it("fetches once, then serves the cache within the hour", async () => {
    const id = await athleteWithRunna();
    const calls = runna(ok);
    const plan = await currentPlan(env, id, NOW);
    expect(plan?.next?.type).toBe("EASY_RUN");
    expect(await currentPlan(env, id, NOW + 60_000)).toEqual(plan);
    expect(calls).toHaveLength(1);
  });

  it("asks again with the stored ETag after the TTL; a 304 keeps the plan and refreshes the cache", async () => {
    const id = await athleteWithRunna();
    runna(ok);
    const plan = await currentPlan(env, id, NOW);
    const calls = runna(() => new Response(null, { status: 304 }));
    const later = NOW + PLAN_TTL_MS + 1;
    expect(await currentPlan(env, id, later)).toEqual(plan);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.get("If-None-Match")).toBe('"v1"');
    expect((await getPlanCache(env.DB, id))?.expiresAt).toBe(later + PLAN_TTL_MS);
  });

  it("is null and drops the cache on a 404", async () => {
    const id = await athleteWithRunna();
    runna(ok);
    await currentPlan(env, id, NOW);
    runna(() => new Response("gone", { status: 404 }));
    expect(await currentPlan(env, id, NOW + PLAN_TTL_MS + 1)).toBeNull();
    expect(await getPlanCache(env.DB, id)).toBeNull();
  });

  it("serves the stale plan on a 500 or a thrown fetch", async () => {
    const id = await athleteWithRunna();
    runna(ok);
    const plan = await currentPlan(env, id, NOW);
    runna(() => new Response("down", { status: 500 }));
    expect(await currentPlan(env, id, NOW + PLAN_TTL_MS + 1)).toEqual(plan);
    runna(() => {
      throw new Error("network");
    });
    expect(await currentPlan(env, id, NOW + PLAN_TTL_MS + 2)).toEqual(plan);
  });

  it("treats a body over 1 MB as failed", async () => {
    const id = await athleteWithRunna();
    runna(() => new Response(`${fixture}${"X".repeat(MAX_FEED_BYTES)}`));
    expect(await currentPlan(env, id, NOW)).toBeNull();
    expect(await getPlanCache(env.DB, id)).toBeNull();
  });

  it("is null when the sealed URL cannot be opened, and never throws", async () => {
    const id = await athleteWithRunna();
    await env.DB.prepare("UPDATE athletes SET enc_runna_url = 'garbage' WHERE athlete_id = ?1").bind(id).run();
    const calls = runna(ok);
    expect(await currentPlan(env, id, NOW)).toBeNull();
    expect(calls).toHaveLength(0);
  });

  it("does not refetch within the hour after a failure or an unreadable feed", async () => {
    for (const bad of [() => new Response("down", { status: 500 }), () => new Response("not a calendar")]) {
      const id = await athleteWithRunna();
      runna(ok);
      const plan = await currentPlan(env, id, NOW);
      const calls = runna(bad);
      const later = NOW + PLAN_TTL_MS + 1;
      expect(await currentPlan(env, id, later)).toEqual(plan);
      expect(await currentPlan(env, id, later + 60_000)).toEqual(plan);
      expect(calls).toHaveLength(1);
    }
  });

  it("does not fetch a sealed URL that is not a Runna feed", async () => {
    const id = await athleteWithRunna();
    await env.DB.prepare("UPDATE athletes SET enc_runna_url = ?2 WHERE athlete_id = ?1")
      .bind(id, await sealSecret("https://example.com/x.ics", id, KEY))
      .run();
    const calls = runna(ok);
    expect(await currentPlan(env, id, NOW)).toBeNull();
    expect(calls).toHaveLength(0);
  });

  it("is null without TOKEN_ENC_KEY, without a fetch or a throw", async () => {
    const id = await athleteWithRunna();
    const calls = runna(ok);
    expect(await currentPlan({ ...env, TOKEN_ENC_KEY: undefined }, id, NOW)).toBeNull();
    expect(calls).toHaveLength(0);
  });
});
