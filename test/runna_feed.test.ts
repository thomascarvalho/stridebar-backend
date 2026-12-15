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
    // As strict as the runtime's fetch about its options: it refuses `redirect: "error"`, for one.
    new Request(url, init);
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

  it("is null on a 404 and drops the plan, keeping only a mark that the feed is gone", async () => {
    const id = await athleteWithRunna();
    runna(ok);
    await currentPlan(env, id, NOW);
    runna(() => new Response("gone", { status: 404 }));
    const later = NOW + PLAN_TTL_MS + 1;
    expect(await currentPlan(env, id, later)).toBeNull();
    const cache = await getPlanCache(env.DB, id);
    expect(cache?.json).not.toContain("workouts");
    expect(cache?.etag).toBeNull();
    expect(cache?.expiresAt).toBe(later + PLAN_TTL_MS);
  });

  it("reads a gone feed at most once an hour, and gives the plan again once it is back", async () => {
    for (const status of [403, 404, 410]) {
      const id = await athleteWithRunna();
      const gone = runna(() => new Response("gone", { status }));
      expect(await currentPlan(env, id, NOW)).toBeNull();
      expect(await currentPlan(env, id, NOW + 60_000)).toBeNull();
      expect(await currentPlan(env, id, NOW + PLAN_TTL_MS - 1)).toBeNull();
      expect(gone).toHaveLength(1);

      const back = runna(ok);
      const plan = await currentPlan(env, id, NOW + PLAN_TTL_MS + 1);
      expect(plan?.next?.type).toBe("EASY_RUN");
      expect(back).toHaveLength(1);
      expect(back[0]?.get("If-None-Match")).toBeNull();
    }
  });

  it("reads a failing feed with no plan cached at most once an hour", async () => {
    for (const bad of [
      () => new Response("down", { status: 500 }),
      () => new Response("not a calendar"),
      () => {
        throw new Error("network");
      },
    ]) {
      const id = await athleteWithRunna();
      const calls = runna(bad);
      expect(await currentPlan(env, id, NOW)).toBeNull();
      expect(await currentPlan(env, id, NOW + 60_000)).toBeNull();
      expect(await currentPlan(env, id, NOW + PLAN_TTL_MS - 1)).toBeNull();
      expect(calls).toHaveLength(1);
      const again = runna(ok);
      expect((await currentPlan(env, id, NOW + PLAN_TTL_MS + 1))?.next?.type).toBe("EASY_RUN");
      expect(again).toHaveLength(1);
    }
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

  it("does not follow a redirect: the feed must answer from cal.runna.com itself", async () => {
    const id = await athleteWithRunna();
    const calls = runna(() => new Response(null, { status: 301, headers: { Location: "https://example.com/x.ics" } }));
    expect(await currentPlan({ ...env, TOKEN_ENC_KEY: KEY }, id, NOW)).toBeNull();
    expect(calls).toHaveLength(1);
  });

  it("treats a body over 1 MB as failed", async () => {
    const id = await athleteWithRunna();
    runna(() => new Response(`${fixture}${"X".repeat(MAX_FEED_BYTES)}`));
    expect(await currentPlan(env, id, NOW)).toBeNull();
    expect((await getPlanCache(env.DB, id))?.json).not.toContain("workouts");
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
