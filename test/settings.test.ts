import { env, exports } from "cloudflare:workers";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index.ts";
import type { Env } from "../src/env.ts";
import { base64url, openSecret, randomBytes, sealSecret, sha256Hex } from "../src/store/crypto.ts";
import { createSession, getPlanCache, storePlanCache } from "../src/store/db.ts";
import { currentPlan } from "../src/runna/feed.ts";
import fixture from "./fixtures/runna.ics?raw";

const BASE = "https://stridebar.test";
const KEY = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=";
// Made-up feeds: Runna's address shape, a hex id nobody has.
const FEED = "https://cal.runna.com/0123456789abcdef0123456789abcdef.ics";
const MIXED = "https://cal.runna.com/0123456789abcdef0123456789ABCDEF.ics";
const NOW = Date.parse("2026-12-15T10:00:00Z");

const call = (path: string, init: RequestInit = {}) =>
  exports.default.fetch(new Request(`${BASE}${path}`, { redirect: "manual", ...init }));

let seq = 7000;
/** An athlete with a bar's worth of row, a summary cached, and a live session: returns the id and the cookie. */
async function signedIn(options: { runna?: string } = {}) {
  const id = ++seq;
  await env.DB.prepare(
    "INSERT INTO athletes (athlete_id, enc_tokens, expires_at, scope, firstname, version, created_at, enc_runna_url) VALUES (?1, 'x', 0, 'read', 'Robin', 0, 0, ?2)",
  )
    .bind(id, options.runna === undefined ? null : await sealSecret(options.runna, id, KEY))
    .run();
  await env.DB.prepare("INSERT INTO summaries (athlete_id, sport, json, expires_at) VALUES (?1, 'run', '{}', ?2)")
    .bind(id, Date.now() + 900_000)
    .run();
  const token = base64url(randomBytes(32));
  await createSession(env.DB, await sha256Hex(token), id, Date.now() + 3_600_000);
  return { id, cookie: `__Host-sid=${token}` };
}

const post = (path: string, cookie: string, form: Record<string, string> = {}, origin: string | null = BASE) =>
  call(path, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Cookie: cookie,
      ...(origin === null ? {} : { Origin: origin }),
    },
    body: new URLSearchParams(form),
  });

/** Runna, faked: answers `answer` for cal.runna.com; every request is kept. */
function runna(answer: () => Response) {
  const seen: string[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    seen.push(url);
    // As strict as the runtime's fetch about its options.
    new Request(url, init);
    if (new URL(url).hostname !== "cal.runna.com") return new Response("unexpected", { status: 500 });
    return answer();
  });
  return seen;
}

const row = (id: number) =>
  env.DB.prepare("SELECT enc_runna_url FROM athletes WHERE athlete_id = ?1")
    .bind(id)
    .first<{ enc_runna_url: string | null }>();
const summaries = async (id: number) =>
  (await env.DB.prepare("SELECT COUNT(*) AS n FROM summaries WHERE athlete_id = ?1").bind(id).first<{ n: number }>())
    ?.n;

function expectHtmlHeaders(res: Response, html: string) {
  expect(res.headers.get("Content-Security-Policy")).toContain("default-src 'none'");
  expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
  expect(res.headers.get("Referrer-Policy")).toBe("no-referrer");
  expect(html).not.toContain("<script");
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("GET /settings", () => {
  it("without a session, shows the sign-in page", async () => {
    const res = await call("/settings");
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("Sign in to your settings");
    // Said before Strava's page: a person without a paired bar has nothing to set here.
    expect(html).toContain("This page is for BUSY Bars paired with Stride Bar");
    expect(html.indexOf("This page is for BUSY Bars")).toBeLessThan(html.indexOf('href="/signin"'));
    expect(html).toContain('href="/signin"');
    expect(html).toContain("/static/strava/connect-with-strava.png");
    expect(html).not.toContain('name="url"');
    expectHtmlHeaders(res, html);
  });

  it("with an expired session, or one whose athlete was forgotten, shows the sign-in page", async () => {
    const expired = await signedIn();
    await env.DB.prepare("UPDATE web_sessions SET expires_at = 1 WHERE athlete_id = ?1").bind(expired.id).run();
    const gone = await signedIn();
    await env.DB.prepare("DELETE FROM athletes WHERE athlete_id = ?1").bind(gone.id).run();
    for (const { cookie } of [expired, gone, { cookie: "__Host-sid=not-a-token" }]) {
      const res = await call("/settings", { headers: { Cookie: cookie } });
      expect(res.status).toBe(200);
      const html = await res.text();
      expect(html).toContain("Sign in to your settings");
      expect(html).not.toContain('name="url"');
    }
  });

  it("with a session and no URL, shows the form, the how-to and the sign-out button", async () => {
    const { cookie } = await signedIn();
    const res = await call("/settings", { headers: { Cookie: cookie } });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("Runna calendar (optional)");
    expect(html).toMatch(/<form[^>]+method="post"[^>]+action="\/settings\/runna"/);
    expect(html).toMatch(/<input[^>]+type="url"[^>]+name="url"/);
    expect(html).toContain("Profile → Connected Apps &#38; Devices → Calendars → Other Calendar, then copy the link.");
    expect((html.match(/<li>/g) ?? []).length).toBeGreaterThanOrEqual(3);
    expect(html).toContain("Stride Bar reads your upcoming workouts once an hour.");
    expect(html).toMatch(/<form[^>]+action="\/signout"/);
    expect(html).not.toContain("/settings/runna/delete");
    // "Runna" stays out of our name, and the affiliation line is said once.
    expect(html).toContain("<title>Stride Bar</title>");
    expect(html.match(/not affiliated with Runna/g)).toHaveLength(1);
    expect(html).toContain("Stride Bar is not affiliated with Runna.");
    expectHtmlHeaders(res, html);
  });
});

describe("GET /settings with a feed Runna no longer shares", () => {
  it("says so, instead of an empty plan", async () => {
    const { id, cookie } = await signedIn({ runna: FEED });
    runna(() => new Response("gone", { status: 410 }));
    expect(await currentPlan(env, id, Date.now())).toBeNull();
    const res = await call("/settings", { headers: { Cookie: cookie } });
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(html).toContain("Runna no longer shares this calendar. Copy the link again from the Runna app.");
    expect(html).not.toContain("No upcoming workout in your plan.");
    expect(html).toContain("/settings/runna/delete");
  });
});

describe("POST /settings/runna", () => {
  it("refuses a URL that is not Runna's feed: 400, nothing stored, no fetch, the input not echoed", async () => {
    const { id, cookie } = await signedIn();
    const seen = runna(() => new Response(fixture));
    for (const url of [
      "http://cal.runna.com/0123456789abcdef0123456789abcdef.ics",
      "https://cal.runna.com.evil.test/0123456789abcdef0123456789abcdef.ics",
      "https://evil.test/0123456789abcdef0123456789abcdef.ics",
      "https://calendar.google.com/calendar/ical/someone%40example.com/private-0123456789abcdef/basic.ics",
      'https://cal.runna.com/"><script>alert(1)</script>.ics',
      "",
    ]) {
      const res = await post("/settings/runna", cookie, { url });
      expect(res.status).toBe(400);
      const html = await res.text();
      expect(html).toContain("This is not a Runna calendar link");
      expect(html).not.toContain("<script");
      if (url !== "") expect(html).not.toContain(url);
      expectHtmlHeaders(res, html);
    }
    expect(seen).toEqual([]);
    expect((await row(id))?.enc_runna_url).toBeNull();
    expect(await getPlanCache(env.DB, id)).toBeNull();
    expect(await summaries(id)).toBe(1);
  });

  it("a feed Runna does not share: 400, nothing stored", async () => {
    const { id, cookie } = await signedIn();
    runna(() => new Response("Not found", { status: 404 }));
    const res = await post("/settings/runna", cookie, { url: FEED });
    expect(res.status).toBe(400);
    expect(await res.text()).toContain("Runna does not share this calendar");
    expect((await row(id))?.enc_runna_url).toBeNull();
    expect(await getPlanCache(env.DB, id)).toBeNull();
    expect(await summaries(id)).toBe(1);
  });

  it("a feed without a plan: 400, nothing stored", async () => {
    const { id, cookie } = await signedIn();
    runna(() => new Response("BEGIN:VCALENDAR\r\nPRODID:-//Runna//EN\r\nEND:VCALENDAR\r\n"));
    const res = await post("/settings/runna", cookie, { url: FEED });
    expect(res.status).toBe(400);
    expect(await res.text()).toContain("no Runna plan in this calendar");
    expect((await row(id))?.enc_runna_url).toBeNull();
    expect(await getPlanCache(env.DB, id)).toBeNull();
  });

  it("a feed that cannot be read now: 400, nothing stored", async () => {
    const { id, cookie } = await signedIn();
    runna(() => new Response("oops", { status: 500 }));
    const res = await post("/settings/runna", cookie, { url: FEED });
    expect(res.status).toBe(400);
    expect(await res.text()).toContain("Runna did not answer");
    expect((await row(id))?.enc_runna_url).toBeNull();
  });

  it("saves a valid feed: sealed URL, plan cache, summaries dropped, then the page shows the hint and the next workout", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    const { id, cookie } = await signedIn();
    const seen = runna(() => new Response(fixture, { headers: { ETag: '"v1"' } }));
    const logs = [vi.spyOn(console, "info"), vi.spyOn(console, "log"), vi.spyOn(console, "error")];

    const res = await post("/settings/runna", cookie, { url: `  ${MIXED}\n` });
    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toBe("/settings");
    expect(seen).toHaveLength(1);

    const sealed = (await row(id))?.enc_runna_url ?? "";
    expect(sealed).not.toContain("runna");
    expect(await openSecret(sealed, id, KEY)).toBe(MIXED);
    const cache = await getPlanCache(env.DB, id);
    expect(cache?.etag).toBe('"v1"');
    expect(cache?.expiresAt).toBe(NOW + 3_600_000);
    expect(JSON.parse(cache?.json ?? "{}").workouts[0]).toMatchObject({ date: "2026-12-17", type: "EASY_RUN" });
    expect(await summaries(id)).toBe(0);

    for (const spy of logs) expect(JSON.stringify(spy.mock.calls).toLowerCase()).not.toContain("cal.runna.com");

    const page = await call("/settings", { headers: { Cookie: cookie } });
    const html = await page.text();
    expect(html).toContain("…EF.ics");
    expect(html.toLowerCase()).not.toContain("0123456789abcdef0123456789abcdef");
    expect(html).toContain("Thu 17 Dec: EASY_RUN, 7 km");
    expect(html).toContain('action="/settings/runna/delete"');
    expect(html).not.toMatch(/<input[^>]+name="url"/);
  });

  it("shows a strength day's duration when it has no distance", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.parse("2026-12-18T08:00:00Z"));
    const { id, cookie } = await signedIn({ runna: FEED });
    await storePlanCache(
      env.DB,
      id,
      JSON.stringify({
        tz: "Europe/Paris",
        done: 0,
        workouts: [{ date: "2026-12-18", week: 13, type: "LEGS_AND_CORE", km: null, duration_s: 1800 }],
      }),
      null,
      Date.now() + 3_600_000,
    );
    const html = await (await call("/settings", { headers: { Cookie: cookie } })).text();
    expect(html).toContain("Fri 18 Dec: LEGS_AND_CORE, 30 min");
    expect(html).toContain("…ef.ics");
  });

  it("allows 10 saves an hour per athlete: the 11th gets 429 and makes no fetch", async () => {
    const { id, cookie } = await signedIn();
    const seen = runna(() => new Response("Not found", { status: 404 }));
    for (let i = 0; i < 10; i++) expect((await post("/settings/runna", cookie, { url: FEED })).status).toBe(400);
    expect(seen).toHaveLength(10);
    const res = await post("/settings/runna", cookie, { url: FEED });
    expect(res.status).toBe(429);
    const html = await res.text();
    expect(html).toContain("Too many tries");
    expect(html).toContain('name="url"');
    expect(seen).toHaveLength(10);
    expect((await row(id))?.enc_runna_url).toBeNull();
  });

  it("without the encryption key: 503, nothing stored, no fetch", async () => {
    const { id, cookie } = await signedIn();
    const seen = runna(() => new Response(fixture));
    const ctx = createExecutionContext();
    const res = await worker.fetch(
      new Request(`${BASE}/settings/runna`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", Cookie: cookie, Origin: BASE },
        body: new URLSearchParams({ url: FEED }),
      }),
      { ...env, TOKEN_ENC_KEY: undefined } as Env,
      ctx,
    );
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(503);
    expect(await res.text()).toContain("Stride Bar cannot connect");
    expect(seen).toEqual([]);
    expect((await row(id))?.enc_runna_url).toBeNull();
  });
});

describe("POST /settings/runna/delete", () => {
  it("forgets the URL, the plan cache and the summaries", async () => {
    const { id, cookie } = await signedIn({ runna: FEED });
    await storePlanCache(env.DB, id, '{"tz":null,"done":0,"workouts":[]}', null, Date.now() + 3_600_000);
    const res = await post("/settings/runna/delete", cookie);
    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toBe("/settings");
    expect((await row(id))?.enc_runna_url).toBeNull();
    expect(await getPlanCache(env.DB, id)).toBeNull();
    expect(await summaries(id)).toBe(0);
  });
});

describe("one transaction", () => {
  /** Calls the Worker with a D1 that records the size of each batch. */
  async function recorded(path: string, cookie: string, form: Record<string, string> = {}) {
    const batches: number[] = [];
    const db = new Proxy(env.DB, {
      get(target, prop) {
        if (prop === "batch")
          return (statements: D1PreparedStatement[]) => {
            batches.push(statements.length);
            return target.batch(statements);
          };
        const value = Reflect.get(target, prop, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const ctx = createExecutionContext();
    const res = await worker.fetch(
      new Request(`${BASE}${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", Cookie: cookie, Origin: BASE },
        body: new URLSearchParams(form),
      }),
      { ...env, DB: db } as Env,
      ctx,
    );
    await waitOnExecutionContext(ctx);
    return { res, batches };
  }

  it("saves the plan, the URL and drops the summaries in one batch", async () => {
    const { cookie } = await signedIn();
    runna(() => new Response(fixture));
    const { res, batches } = await recorded("/settings/runna", cookie, { url: FEED });
    expect(res.status).toBe(303);
    expect(batches).toEqual([3]);
  });

  it("removes the URL, the plan and the summaries in one batch", async () => {
    const { cookie } = await signedIn({ runna: FEED });
    const { res, batches } = await recorded("/settings/runna/delete", cookie);
    expect(res.status).toBe(303);
    expect(batches).toEqual([3]);
  });
});

describe("both POSTs", () => {
  for (const path of ["/settings/runna", "/settings/runna/delete"]) {
    it(`${path}: 403 without our Origin, before anything else`, async () => {
      const { id, cookie } = await signedIn({ runna: FEED });
      const seen = runna(() => new Response(fixture));
      for (const origin of [null, "https://evil.test"]) {
        const res = await post(path, cookie, { url: FEED }, origin);
        expect(res.status).toBe(403);
      }
      expect(seen).toEqual([]);
      expect((await row(id))?.enc_runna_url).not.toBeNull();
      expect(await summaries(id)).toBe(1);
    });

    it(`${path}: 303 to /settings without a session, or with a forgotten athlete's`, async () => {
      const gone = await signedIn();
      await env.DB.prepare("DELETE FROM athletes WHERE athlete_id = ?1").bind(gone.id).run();
      const seen = runna(() => new Response(fixture));
      for (const cookie of ["", gone.cookie]) {
        const res = await post(path, cookie, { url: FEED });
        expect(res.status).toBe(303);
        expect(res.headers.get("Location")).toBe("/settings");
      }
      expect(seen).toEqual([]);
    });
  }
});

describe("same-origin form posts", () => {
  // A browser posting our own form from a page served with `Referrer-Policy: no-referrer` sends `Origin: null`;
  // `Sec-Fetch-Site: same-origin` is what tells us the form was ours.
  const postWith = (path: string, cookie: string, headers: Record<string, string>, form: Record<string, string> = {}) =>
    call(path, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Cookie: cookie, ...headers },
      body: new URLSearchParams(form),
    });

  it("Save: Origin null with Sec-Fetch-Site same-origin is accepted", async () => {
    const { id, cookie } = await signedIn();
    runna(() => new Response(fixture));
    const res = await postWith(
      "/settings/runna",
      cookie,
      { Origin: "null", "Sec-Fetch-Site": "same-origin" },
      { url: FEED },
    );
    expect(res.status).toBe(303);
    expect((await row(id))?.enc_runna_url).not.toBeNull();
  });

  it("Remove: Origin null with Sec-Fetch-Site same-origin is accepted", async () => {
    const { id, cookie } = await signedIn({ runna: FEED });
    const res = await postWith("/settings/runna/delete", cookie, { Origin: "null", "Sec-Fetch-Site": "same-origin" });
    expect(res.status).toBe(303);
    expect((await row(id))?.enc_runna_url).toBeNull();
  });

  for (const path of ["/settings/runna", "/settings/runna/delete"]) {
    it(`${path}: refused cross-site whatever the Origin, without headers, or with Origin null alone`, async () => {
      const { id, cookie } = await signedIn({ runna: FEED });
      const seen = runna(() => new Response(fixture));
      const refusedHeaders: Record<string, string>[] = [
        { "Sec-Fetch-Site": "cross-site", Origin: BASE },
        { "Sec-Fetch-Site": "cross-site", Origin: "null" },
        { "Sec-Fetch-Site": "cross-site", Origin: "https://evil.test" },
        { "Sec-Fetch-Site": "same-site", Origin: "null" },
        { Origin: "null" },
        {},
      ];
      for (const headers of refusedHeaders) {
        const res = await postWith(path, cookie, headers, { url: FEED });
        expect(res.status).toBe(403);
        const html = await res.text();
        expect(res.headers.get("Content-Type")).toContain("text/html");
        expect(html).toContain("Request refused");
        expect(html).toContain("Please go back to Settings and try again.");
        expect(html).toContain('href="/settings"');
        expectHtmlHeaders(res, html);
      }
      expect(seen).toEqual([]);
      expect((await row(id))?.enc_runna_url).not.toBeNull();
    });
  }
});

describe("another host", () => {
  // The Worker still answers on its workers.dev address: a cookie set there would never reach BASE_URL.
  const OTHER = "https://stridebar.example.workers.dev";

  it("GET /settings and GET /signin redirect to the same path on BASE_URL's origin", async () => {
    for (const path of ["/settings", "/signin"]) {
      const res = await exports.default.fetch(new Request(`${OTHER}${path}`, { redirect: "manual" }));
      expect(res.status).toBe(302);
      expect(res.headers.get("Location")).toBe(`${BASE}${path}`);
      expect(res.headers.get("Set-Cookie")).toBeNull();
    }
  });

  it("does not redirect on BASE_URL's origin", async () => {
    expect((await call("/settings")).status).toBe(200);
    const signin = await call("/signin");
    expect(signin.status).toBe(302);
    expect(signin.headers.get("Location")).not.toContain(BASE);
  });

  it("leaves the bar's API alone", async () => {
    const pair = await exports.default.fetch(
      new Request(`${OTHER}/pair`, { method: "POST", headers: { "CF-Connecting-IP": "203.0.113.77" } }),
    );
    expect(pair.status).toBe(200);
    const { device_token } = (await pair.json()) as { device_token: string };
    const auth = { Authorization: `Bearer ${device_token}` };
    expect((await exports.default.fetch(new Request(`${OTHER}/pair/status`, { headers: auth }))).status).toBe(200);
    expect((await exports.default.fetch(new Request(`${OTHER}/bar/summary`, { headers: auth }))).status).toBe(409);
    expect(
      (await exports.default.fetch(new Request(`${OTHER}/bar/device`, { method: "DELETE", headers: auth }))).status,
    ).toBe(204);
  });
});
