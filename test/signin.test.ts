import { env, exports } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { Hono } from "hono";
import worker from "../src/index.ts";
import type { Env } from "../src/env.ts";
import { openTokens, sha256Hex } from "../src/store/crypto.ts";
import { sameOrigin, sessionOf } from "../src/web/session.ts";

const BASE = "https://stridebar.test";
const KEY = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=";
// Redirects are not followed: the Worker's own fetcher would follow them back into itself.
const call = (path: string, init: RequestInit = {}) =>
  exports.default.fetch(new Request(`${BASE}${path}`, { redirect: "manual", ...init }));
const DESKTOP = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 Safari/605.1.15";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148";
const SCOPE = "read,activity:read_all";

let ipCounter = 0;
const nextIp = () => `198.51.100.${++ipCounter}`;

/** The `name=value` of a cookie the response sets, and its whole Set-Cookie line. */
function cookieOf(res: Response, name: string): { pair: string; line: string } | null {
  for (const line of res.headers.getSetCookie()) {
    if (line.startsWith(`${name}=`)) return { pair: line.split(";")[0] ?? "", line };
  }
  return null;
}

/** A sign-in started from this browser: the state and the cookie that binds it to the browser. */
async function signin(userAgent = DESKTOP, ip = nextIp()) {
  const res = await call("/signin", { headers: { "User-Agent": userAgent, "CF-Connecting-IP": ip } });
  expect(res.status).toBe(302);
  const url = new URL(res.headers.get("Location") ?? "");
  const state = url.searchParams.get("state") ?? "";
  const bind = cookieOf(res, "__Host-oauth")?.pair ?? "";
  return { url, state, bind };
}

const callback = (query: Record<string, string>, cookie = "") =>
  call(`/strava/callback?${new URLSearchParams(query)}`, cookie === "" ? {} : { headers: { Cookie: cookie } });

/** Strava, faked: the token endpoint answers `granted`, the revoke endpoint 200. Calls are kept. */
function strava(athleteId: number, tokens = { access_token: "acc-new-1", refresh_token: "ref-new-1" }) {
  const seen: { url: string; body: string }[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    seen.push({ url, body: String(init?.body ?? "") });
    if (url.endsWith("/oauth/revoke")) return new Response("{}", { status: 200 });
    return Response.json({
      token_type: "Bearer",
      expires_at: 1_900_000_000,
      ...tokens,
      athlete: { id: athleteId, firstname: "Robin" },
    });
  });
  return seen;
}

/** A bar paired with `athleteId` through the usual flow, from this browser; returns the session cookie set. */
async function pairWith(athleteId: number) {
  const bar = (await (await call("/pair", { method: "POST", headers: { "CF-Connecting-IP": nextIp() } })).json()) as {
    pair_code: string;
    device_token: string;
  };
  const res = await call("/connect", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "User-Agent": IPHONE,
      "CF-Connecting-IP": nextIp(),
    },
    body: new URLSearchParams({ code: bar.pair_code }),
  });
  const html = await res.text();
  const href = /<a class="strava" href="([^"]+)"/.exec(html)?.[1] ?? "";
  const state = new URL(href.replace(/&#38;/g, "&")).searchParams.get("state") ?? "";
  const bind = cookieOf(res, "__Host-oauth")?.pair ?? "";
  strava(athleteId, { access_token: "acc-old-0", refresh_token: "ref-old-0" });
  const done = await callback({ state, code: "pair-code-abc", scope: SCOPE }, bind);
  vi.restoreAllMocks();
  return { bar, state, bind, done, session: cookieOf(done, "__Host-sid")?.pair ?? "" };
}

const tokensOf = async (athleteId: number) => {
  const row = await env.DB.prepare("SELECT enc_tokens FROM athletes WHERE athlete_id = ?1")
    .bind(athleteId)
    .first<{ enc_tokens: string }>();
  return row === null ? null : openTokens(row.enc_tokens, athleteId, KEY);
};

const signout = (cookie: string, origin: string | null, extra: Record<string, string> = {}) =>
  call("/signout", {
    method: "POST",
    headers: { Cookie: cookie, ...(origin === null ? {} : { Origin: origin }), ...extra },
  });

afterEach(() => vi.restoreAllMocks());

describe("GET /signin", () => {
  it("redirects to Strava's consent page with a fresh state, bound to the browser", async () => {
    const { url, state, bind } = await signin();
    expect(`${url.origin}${url.pathname}`).toBe("https://www.strava.com/oauth/authorize");
    expect(url.searchParams.get("redirect_uri")).toBe("https://stridebar.test/strava/callback");
    expect(state).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(bind).toBe(`__Host-oauth=${state}`);

    const mobile = await signin(IPHONE);
    expect(mobile.url.pathname).toBe("/oauth/mobile/authorize");
  });

  it("allows 20 an hour per IP", async () => {
    for (let i = 0; i < 20; i++) await signin(DESKTOP, "203.0.113.77");
    const res = await call("/signin", { headers: { "CF-Connecting-IP": "203.0.113.77" } });
    expect(res.status).toBe(429);
    expect(await res.text()).toContain("Too many attempts");
  });
});

describe("GET /strava/callback, sign-in", () => {
  it("opens a session for an athlete with a bar and stores the new tokens", async () => {
    await pairWith(5101);
    const { state, bind } = await signin();
    strava(5101);
    const logs = vi.spyOn(console, "info");

    const res = await callback({ state, code: "signin-code-1", scope: SCOPE }, bind);
    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toBe("/settings");
    const sid = cookieOf(res, "__Host-sid");
    expect(sid?.line).toMatch(/^__Host-sid=[A-Za-z0-9_-]{43};/);
    for (const part of ["HttpOnly", "Secure", "SameSite=Lax", "Max-Age=3600", "Path=/"])
      expect(sid?.line).toContain(part);
    expect(sid?.line).not.toContain("Domain");
    expect(await tokensOf(5101)).toEqual({ access_token: "acc-new-1", refresh_token: "ref-new-1" });

    // Only the hash is stored.
    const token = sid?.pair.slice("__Host-sid=".length) ?? "";
    const rows = await env.DB.prepare("SELECT * FROM web_sessions WHERE athlete_id = 5101").all();
    expect(JSON.stringify(rows.results)).not.toContain(token);
    expect(rows.results).toContainEqual(expect.objectContaining({ token_hash: await sha256Hex(token) }));

    // The binding cookie is used up.
    expect(cookieOf(res, "__Host-oauth")?.line).toContain("Max-Age=0");

    const logged = JSON.stringify(logs.mock.calls);
    for (const secret of ["acc-new-1", "ref-new-1", "signin-code-1", state, token])
      expect(logged).not.toContain(secret);
  });

  it("asks to pair a bar first for an athlete it does not know, stores nothing and revokes the fresh access", async () => {
    const { state, bind } = await signin();
    const seen = strava(5102);
    const res = await callback({ state, code: "c", scope: SCOPE }, bind);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("Pair a bar first");
    expect(cookieOf(res, "__Host-sid")).toBeNull();
    expect(await env.DB.prepare("SELECT * FROM athletes WHERE athlete_id = 5102").first()).toBeNull();
    await vi.waitFor(() => expect(seen.map((s) => s.url)).toContain("https://www.strava.com/oauth/revoke"));
    expect(seen.find((s) => s.url.endsWith("/revoke"))?.body).toContain("ref-new-1");
  });

  it("asks to pair a bar first for an athlete whose bars are all gone", async () => {
    await env.DB.prepare(
      "INSERT INTO athletes (athlete_id, enc_tokens, expires_at, scope, firstname, version, created_at) VALUES (5103, 'x', 0, 'read', 'A', 0, 0)",
    ).run();
    const { state, bind } = await signin();
    strava(5103);
    const res = await callback({ state, code: "c", scope: SCOPE }, bind);
    expect(await res.text()).toContain("Pair a bar first");
    expect(cookieOf(res, "__Host-sid")).toBeNull();
  });

  it("asks to pair a bar first when Strava's athlete limit is reached", async () => {
    const { state, bind } = await signin();
    vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      Response.json({ message: "Limit of connected athletes exceeded" }, { status: 403 }),
    );
    const res = await callback({ state, code: "c", scope: SCOPE }, bind);
    expect(await res.text()).toContain("Pair a bar first");
  });

  it("refuses a sign-in state from another browser, without calling Strava", async () => {
    await pairWith(5104);
    const { state } = await signin();
    const seen = strava(5104);
    const res = await callback({ state, code: "c", scope: SCOPE });
    expect(res.status).toBe(400);
    const html = await res.text();
    expect(html).toContain("Sign-in expired");
    expect(html).toContain('href="/settings"');
    expect(html).not.toContain("code your bar shows");
    expect(cookieOf(res, "__Host-sid")).toBeNull();
    const other = await signin();
    const res2 = await callback({ state: other.state, code: "c", scope: SCOPE }, "__Host-oauth=someone-elses");
    expect(res2.status).toBe(400);
    expect(seen).toEqual([]);
  });

  it("cancelled or without the activities: the way back is /settings, no session, tokens untouched", async () => {
    await pairWith(5105);
    const a = await signin();
    const seen = strava(5105);
    const cancelled = await callback({ state: a.state, error: "access_denied" }, a.bind);
    expect(cancelled.status).toBe(200);
    expect(await cancelled.text()).toContain('href="/settings"');
    const b = await signin();
    const scope = await callback({ state: b.state, code: "c", scope: "read" }, b.bind);
    expect(scope.status).toBe(403);
    expect(await scope.text()).toContain('href="/settings"');
    for (const res of [cancelled, scope]) expect(cookieOf(res, "__Host-sid")).toBeNull();
    expect(seen).toEqual([]);
    expect(await tokensOf(5105)).toEqual({ access_token: "acc-old-0", refresh_token: "ref-old-0" });
  });

  it("keeps the fresh tokens when a refresh bumps the row between its read and the update", async () => {
    await pairWith(5106);
    const { state, bind } = await signin();
    strava(5106);
    // The athlete's row, as a summary's refresh would leave it, just before the callback's update.
    let bumped = false;
    const db = new Proxy(env.DB, {
      get(target, prop) {
        if (prop !== "prepare") return Reflect.get(target, prop, target);
        return (sql: string) => {
          const real = target.prepare(sql);
          if (bumped || !sql.startsWith("UPDATE athletes SET enc_tokens")) return real;
          bumped = true;
          return {
            bind: (...args: unknown[]) => ({
              run: async () => {
                await target.prepare("UPDATE athletes SET version = version + 1 WHERE athlete_id = 5106").run();
                return real.bind(...args).run();
              },
            }),
          };
        };
      },
    });
    const ctx = createExecutionContext();
    const res = await worker.fetch(
      new Request(`${BASE}/strava/callback?${new URLSearchParams({ state, code: "c", scope: SCOPE })}`, {
        headers: { Cookie: bind },
      }),
      { ...env, DB: db } as Env,
      ctx,
    );
    await waitOnExecutionContext(ctx);
    expect(bumped).toBe(true);
    expect(res.status).toBe(303);
    expect(await tokensOf(5106)).toEqual({ access_token: "acc-new-1", refresh_token: "ref-new-1" });
  });

  it("keeps the HTML headers on the callback's pages", async () => {
    const res = await callback({ state: "nope" });
    expect(res.headers.get("Content-Security-Policy")).toContain("default-src 'none'");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("Referrer-Policy")).toBe("no-referrer");
  });
});

describe("GET /strava/callback, pairing", () => {
  it("also opens a session, and links to /settings", async () => {
    const { done, session } = await pairWith(5201);
    expect(done.status).toBe(200);
    const html = await done.text();
    expect(html).toContain("All set: look at your BUSY Bar");
    expect(html).toContain("Training with Runna? Add your plan in Settings.");
    expect(html).toContain('href="/settings"');
    expect(session).toMatch(/^__Host-sid=[A-Za-z0-9_-]{43}$/);
    const row = await env.DB.prepare("SELECT athlete_id FROM web_sessions WHERE token_hash = ?1")
      .bind(await sha256Hex(session.slice("__Host-sid=".length)))
      .first();
    expect(row).toEqual({ athlete_id: 5201 });
  });

  it("pairs but opens no session from a browser that did not start it", async () => {
    const bar = (await (await call("/pair", { method: "POST", headers: { "CF-Connecting-IP": nextIp() } })).json()) as {
      pair_code: string;
    };
    const res = await call("/connect", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", "CF-Connecting-IP": nextIp() },
      body: new URLSearchParams({ code: bar.pair_code }),
    });
    const href = /<a class="strava" href="([^"]+)"/.exec(await res.text())?.[1] ?? "";
    const state = new URL(href.replace(/&#38;/g, "&")).searchParams.get("state") ?? "";
    strava(5202);
    const done = await callback({ state, code: "c", scope: SCOPE });
    expect(done.status).toBe(200);
    expect(cookieOf(done, "__Host-sid")).toBeNull();
    expect(await env.DB.prepare("SELECT athlete_id FROM athletes WHERE athlete_id = 5202").first()).not.toBeNull();
  });
});

describe("state kinds", () => {
  it("a sign-in state never pairs a bar, a pairing state never signs in", async () => {
    // A sign-in state for an athlete without a bar: the page asks to pair, nothing is linked.
    const { state, bind } = await signin();
    strava(5301);
    await callback({ state, code: "c", scope: SCOPE }, bind);
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM devices WHERE athlete_id = 5301").first()).toEqual({
      n: 0,
    });

    // A pairing state for an athlete who already has a bar: it pairs the new bar (200 page), never a 303 sign-in.
    await pairWith(5302);
    const second = await pairWith(5302);
    expect(second.done.status).toBe(200);
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM devices WHERE athlete_id = 5302").first()).toEqual({
      n: 2,
    });
  });
});

describe("POST /signout", () => {
  it("needs our Origin, then closes the session", async () => {
    const { session } = await pairWith(5401);
    expect((await signout(session, null)).status).toBe(403);
    expect((await signout(session, "https://evil.test")).status).toBe(403);
    const hash = await sha256Hex(session.slice("__Host-sid=".length));
    const still = await env.DB.prepare("SELECT 1 AS ok FROM web_sessions WHERE token_hash = ?1").bind(hash).first();
    expect(still).toEqual({ ok: 1 });

    const res = await signout(session, BASE);
    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toBe("/");
    expect(cookieOf(res, "__Host-sid")?.line).toContain("Max-Age=0");
    expect(await env.DB.prepare("SELECT 1 FROM web_sessions WHERE token_hash = ?1").bind(hash).first()).toBeNull();
  });

  it("accepts our own form sent with Origin null and Sec-Fetch-Site same-origin", async () => {
    const { session } = await pairWith(5402);
    const res = await signout(session, "null", { "Sec-Fetch-Site": "same-origin" });
    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toBe("/");
  });

  it("refuses a cross-site post whatever its Origin, and Origin null alone, with a page", async () => {
    const { session } = await pairWith(5403);
    for (const [origin, extra] of [
      [BASE, { "Sec-Fetch-Site": "cross-site" }],
      ["null", { "Sec-Fetch-Site": "cross-site" }],
      ["null", {}],
      [null, {}],
    ] as const) {
      const res = await signout(session, origin, extra);
      expect(res.status).toBe(403);
      const html = await res.text();
      expect(html).toContain("Request refused");
      expect(html).toContain('href="/settings"');
    }
    const hash = await sha256Hex(session.slice("__Host-sid=".length));
    expect(await env.DB.prepare("SELECT 1 AS ok FROM web_sessions WHERE token_hash = ?1").bind(hash).first()).toEqual({
      ok: 1,
    });
  });
});

describe("sessionOf", () => {
  // A route of its own, to read a session the way the settings pages will.
  const app = new Hono<{ Bindings: Env }>().get("/who", async (c) =>
    c.json({ athlete: await sessionOf(c, Date.now()), sameOrigin: sameOrigin(c) }),
  );
  const who = async (cookie: string, origin?: string) =>
    (
      await app.request("/who", { headers: { Cookie: cookie, ...(origin ? { Origin: origin } : {}) } }, env)
    ).json() as Promise<{
      athlete: number | null;
      sameOrigin: boolean;
    }>;

  it("knows the athlete of a live session, nobody once it expired or for a made-up cookie", async () => {
    const { session } = await pairWith(5501);
    expect(await who(session, BASE)).toEqual({ athlete: 5501, sameOrigin: true });
    expect(await who("__Host-sid=made-up")).toEqual({ athlete: null, sameOrigin: false });
    await env.DB.prepare("UPDATE web_sessions SET expires_at = 1 WHERE athlete_id = 5501").run();
    expect((await who(session)).athlete).toBeNull();
  });
});
