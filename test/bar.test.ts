import { env, exports } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openTokens, sealSecret, sealTokens, sha256Hex } from "../src/store/crypto.ts";
import fixture from "./fixtures/runna.ics?raw";

const BASE = "https://stridebar.test";
const KEY = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=";
const call = (path: string, init: RequestInit = {}) => exports.default.fetch(new Request(`${BASE}${path}`, init));

let ip = 0;
let athleteSeq = 100;

/** A bar paired with a new athlete whose access token expires at `expiresAt`. */
async function linkedBar(expiresAt = Date.now() + 3_600_000) {
  const res = await call("/pair", { method: "POST", headers: { "CF-Connecting-IP": `203.0.113.${++ip}` } });
  const { device_token } = (await res.json()) as { device_token: string };
  const athleteId = ++athleteSeq;
  const enc = await sealTokens(
    { access_token: `access-${athleteId}`, refresh_token: `refresh-${athleteId}` },
    athleteId,
    KEY,
  );
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO athletes (athlete_id, enc_tokens, expires_at, scope, firstname, created_at) VALUES (?1, ?2, ?3, 'read,activity:read_all', 'T', 0)",
    ).bind(athleteId, enc, expiresAt),
    env.DB.prepare("UPDATE devices SET athlete_id = ?1 WHERE device_hash = ?2").bind(
      athleteId,
      await sha256Hex(device_token),
    ),
  ]);
  return { token: device_token, athleteId };
}

const summary = (token: string, sport?: string) =>
  call(`/bar/summary${sport === undefined ? "" : `?sport=${sport}`}`, {
    headers: { Authorization: `Bearer ${token}` },
  });

const today = new Date().toISOString().slice(0, 10);
const run = (id: number, km: number, date = today) => ({
  id,
  sport_type: "Run",
  type: "Run",
  distance: km * 1000,
  moving_time: km * 300,
  total_elevation_gain: 12,
  start_date_local: `${date}T07:00:00Z`,
  utc_offset: 3600,
  map: { summary_polyline: "x".repeat(500) },
});

interface Seen {
  url: URL;
  auth: string | null;
  body: Record<string, unknown> | null;
}

/** A fake Strava: `routes` answers per path; every request is kept. */
function strava(routes: { activities?: (url: URL) => Response; token?: () => Response }) {
  const seen: Seen[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const headers = new Headers(init?.headers);
    seen.push({ url, auth: headers.get("Authorization"), body: init?.body ? JSON.parse(String(init.body)) : null });
    if (url.pathname === "/oauth/token") return routes.token?.() ?? new Response("no", { status: 500 });
    if (url.pathname === "/api/v3/athlete/activities") return routes.activities?.(url) ?? Response.json([]);
    return new Response("unexpected", { status: 404 });
  });
  return seen;
}

afterEach(() => vi.restoreAllMocks());

describe("GET /bar/summary", () => {
  it("answers 401 for an unknown bar, 409 for one not paired yet, 400 for an unknown sport", async () => {
    expect((await summary("x".repeat(43))).status).toBe(401);
    expect((await call("/bar/summary")).status).toBe(401);

    const res = await call("/pair", { method: "POST", headers: { "CF-Connecting-IP": "203.0.113.250" } });
    const { device_token } = (await res.json()) as { device_token: string };
    const pending = await summary(device_token);
    expect(pending.status).toBe(409);
    expect(await pending.json()).toEqual({ error: "not_linked" });

    const { token } = await linkedBar();
    expect((await summary(token, "swim")).status).toBe(400);
  });

  it("serves the contract's summary, small, then from the cache", async () => {
    const { token } = await linkedBar();
    const seen = strava({ activities: () => Response.json([run(1, 10.2), run(2, 5)]) });

    const res = await summary(token);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text.length).toBeLessThan(800);
    const body = JSON.parse(text);
    // The contract's fields first, then the ones added for the visualisations.
    expect(Object.keys(body)).toEqual([
      "v",
      "updated_at",
      "week",
      "days",
      "weeks",
      "streak",
      "month",
      "month_days",
      "months",
      "ytd",
      "last",
      "plan",
    ]);
    expect(body.week).toMatchObject({ km: 15.2, count: 2 });
    expect(body.ytd).toMatchObject({ km: 15.2, count: 2 });
    expect(body.last).toMatchObject({ id: "2", sport: "Run", km: 5 });
    expect(seen).toHaveLength(1);
    expect(seen[0]?.auth).toBe(`Bearer access-${athleteSeq}`);
    expect(seen[0]?.url.searchParams.get("per_page")).toBe("200");

    expect(await (await summary(token)).text()).toBe(text);
    expect(seen).toHaveLength(1);
    // Another sport is another summary: no ride this year, so a look before it too.
    await summary(token, "ride");
    expect(seen.map((s) => [...s.url.searchParams.keys()][0])).toEqual(["after", "after", "before"]);
  });

  it("refreshes a token about to expire, stores the new pair and uses it", async () => {
    const { token, athleteId } = await linkedBar(Date.now() + 60_000);
    const seen = strava({
      token: () =>
        Response.json({
          access_token: "access-new",
          refresh_token: "refresh-new",
          expires_at: Math.floor(Date.now() / 1000) + 21_600,
        }),
      activities: () => Response.json([run(1, 4)]),
    });

    expect((await summary(token)).status).toBe(200);
    expect(seen[0]?.body).toEqual({
      client_id: "12345",
      client_secret: "test-client-secret",
      grant_type: "refresh_token",
      refresh_token: `refresh-${athleteId}`,
    });
    expect(seen[1]?.auth).toBe("Bearer access-new");

    const row = await env.DB.prepare("SELECT enc_tokens, version, expires_at FROM athletes WHERE athlete_id = ?1")
      .bind(athleteId)
      .first<{ enc_tokens: string; version: number; expires_at: number }>();
    expect(row?.version).toBe(1);
    expect(row?.expires_at).toBeGreaterThan(Date.now() + 3_600_000);
    expect(await openTokens(String(row?.enc_tokens), athleteId, KEY)).toEqual({
      access_token: "access-new",
      refresh_token: "refresh-new",
    });
  });

  it("forgets an athlete whose refresh token Strava refuses, and the bar gets 401", async () => {
    const { token, athleteId } = await linkedBar(Date.now() - 1000);
    strava({ token: () => Response.json({ message: "Bad Request", errors: [{ code: "invalid" }] }, { status: 400 }) });
    expect((await summary(token)).status).toBe(401);
    expect(await env.DB.prepare("SELECT * FROM athletes WHERE athlete_id = ?1").bind(athleteId).first()).toBeNull();
    expect((await summary(token)).status).toBe(401);
  });

  it("forgets an athlete who revoked the app (401 on the activities)", async () => {
    const { token, athleteId } = await linkedBar();
    strava({ activities: () => Response.json({ message: "Authorization Error" }, { status: 401 }) });
    expect((await summary(token)).status).toBe(401);
    expect(
      await env.DB.prepare("SELECT COUNT(*) AS n FROM devices WHERE athlete_id = ?1").bind(athleteId).first(),
    ).toEqual({ n: 0 });
  });

  it("rate limited by Strava: the stale summary if there is one, else 503", async () => {
    const { token, athleteId } = await linkedBar();
    strava({
      activities: () =>
        new Response("Rate Limit Exceeded", {
          status: 429,
          headers: { "X-RateLimit-Usage": "101,500", "X-RateLimit-Limit": "100,1000" },
        }),
    });
    const none = await summary(token);
    expect(none.status).toBe(503);
    expect(await none.json()).toEqual({ error: "strava_unavailable" });

    const stale = JSON.stringify({
      v: 1,
      updated_at: "2026-11-27T20:10:00Z",
      week: { km: 1, count: 1, elev_m: 0, moving_s: 60 },
      ytd: { km: 1, count: 1 },
      last: null,
    });
    await env.DB.prepare("INSERT INTO summaries (athlete_id, sport, json, expires_at) VALUES (?1, 'run', ?2, 1)")
      .bind(athleteId, stale)
      .run();
    const res = await summary(token);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(stale);
  });

  it("also serves the stale summary when Strava fails", async () => {
    const { token } = await linkedBar();
    strava({ activities: () => new Response("down", { status: 502 }) });
    expect((await summary(token)).status).toBe(503);
  });

  it("goes through every page, then looks before the year for a last activity if needed", async () => {
    const { token } = await linkedBar();
    const page1 = Array.from({ length: 200 }, (_, i) => run(1000 + i, 1));
    const seen = strava({
      activities: (url) => {
        if (url.searchParams.has("before")) return Response.json([run(5, 42.2, "2025-10-12")]);
        return Response.json(url.searchParams.get("page") === "1" ? page1 : [run(2000, 3)]);
      },
    });
    const body = await (await summary(token)).json<{ ytd: { count: number }; last: { id: string } }>();
    expect(body.ytd.count).toBe(201);
    expect(seen.map((s) => s.url.searchParams.get("page"))).toEqual(["1", "2"]);

    // Rides: none this year, so the newest before it.
    const rides = await (await summary(token, "ride")).json<{ last: unknown }>();
    expect(rides.last).toBeNull();
    expect(seen.some((s) => s.url.searchParams.has("before"))).toBe(true);
  });

  it("asks from the start of the 12 weeks or of the year, whichever comes first, with two days' margin", async () => {
    const { token } = await linkedBar();
    const seen = strava({});
    await summary(token);
    const after = Number(seen[0]?.url.searchParams.get("after")) * 1000;
    const january = Date.UTC(new Date().getUTCFullYear(), 0, 1);
    const monday = (() => {
      const d = Math.floor(Date.now() / 86_400_000);
      return (d - ((((d + 3) % 7) + 7) % 7)) * 86_400_000;
    })();
    expect(after).toBe(Math.min(january, monday - 77 * 86_400_000) - 2 * 86_400_000);
  });
});

describe("the Runna plan in the summary", () => {
  const FEED = "https://cal.runna.com/0123456789abcdef0123456789abcdef.ics";
  const withRunna = async (athleteId: number) =>
    env.DB.prepare("UPDATE athletes SET enc_runna_url = ?2 WHERE athlete_id = ?1")
      .bind(athleteId, await sealSecret(FEED, athleteId, KEY))
      .run();
  /** Strava and Runna faked together, routed by URL. */
  function both(feed: () => Response) {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (url.hostname === "cal.runna.com") return feed();
      if (url.pathname === "/api/v3/athlete/activities") return Response.json([run(1, 5)]);
      return new Response("unexpected", { status: 404 });
    });
  }

  it("is null for an athlete without Runna", async () => {
    const { token } = await linkedBar();
    both(() => new Response("no", { status: 500 }));
    const res = await summary(token);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { plan: unknown }).plan).toBeNull();
  });

  it("carries the next workout when the feed is served", async () => {
    const { token, athleteId } = await linkedBar();
    await withRunna(athleteId);
    both(() => new Response(fixture, { headers: { ETag: '"v1"' } }));
    const res = await summary(token);
    const body = (await res.json()) as { plan: { next: { type: string } } };
    expect(body.plan.next.type).toBe("EASY_RUN");
  });

  it("asks Runna while Strava is still answering, not after", async () => {
    const { token, athleteId } = await linkedBar();
    await withRunna(athleteId);
    let runnaAsked!: () => void;
    const asked = new Promise<void>((resolve) => {
      runnaAsked = resolve;
    });
    let runnaBeforeStrava = false;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (url.hostname === "cal.runna.com") {
        runnaAsked();
        return new Response(fixture);
      }
      if (url.pathname === "/api/v3/athlete/activities") {
        // Strava answers once Runna was asked, or after a while if it never is.
        runnaBeforeStrava = await Promise.race([
          asked.then(() => true),
          new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 2000)),
        ]);
        return Response.json([run(1, 5)]);
      }
      return new Response("unexpected", { status: 404 });
    });
    const res = await summary(token);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { plan: { next: { type: string } } }).plan.next.type).toBe("EASY_RUN");
    expect(runnaBeforeStrava).toBe(true);
  });

  it("forgets a revoked athlete with no plan left behind", async () => {
    const { token, athleteId } = await linkedBar();
    await withRunna(athleteId);
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (url.hostname === "cal.runna.com") return new Response(fixture);
      if (url.pathname === "/api/v3/athlete/activities") return new Response("revoked", { status: 401 });
      return new Response("unexpected", { status: 404 });
    });
    expect((await summary(token)).status).toBe(401);
    expect(await env.DB.prepare("SELECT 1 FROM plans WHERE athlete_id = ?1").bind(athleteId).first()).toBeNull();
  });

  it("stays 200 with a null plan when the feed fails and nothing is cached", async () => {
    const { token, athleteId } = await linkedBar();
    await withRunna(athleteId);
    both(() => new Response("down", { status: 500 }));
    const res = await summary(token);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { plan: unknown }).plan).toBeNull();
  });
});
