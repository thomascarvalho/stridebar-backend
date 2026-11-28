import { env, exports } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openTokens, sha256Hex } from "../src/store/crypto.ts";

const BASE = "https://stridebar.test";
const KEY = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=";
const call = (path: string, init: RequestInit = {}) => exports.default.fetch(new Request(`${BASE}${path}`, init));

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148";
const DESKTOP = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 Safari/605.1.15";

let ipCounter = 0;
async function pairBar() {
  const res = await call("/pair", { method: "POST", headers: { "CF-Connecting-IP": `192.0.2.${++ipCounter}` } });
  return (await res.json()) as { pair_code: string; device_token: string };
}

/** Types the code on the phone and returns the link to Strava's consent page. */
async function connect(code: string, userAgent = IPHONE, ip = "198.51.100.50"): Promise<URL> {
  const res = await call("/connect", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": userAgent, "CF-Connecting-IP": ip },
    body: new URLSearchParams({ code }),
  });
  expect(res.status).toBe(200);
  const html = await res.text();
  const href = /<a class="strava" href="([^"]+)"/.exec(html)?.[1];
  if (href === undefined) throw new Error("no link to Strava");
  return new URL(href.replace(/&#38;/g, "&"));
}

/** The state of a new consent link for `code`. */
async function stateFor(code: string): Promise<string> {
  const state = (await connect(code)).searchParams.get("state");
  if (state === null) throw new Error("no state");
  return state;
}

const callback = (query: Record<string, string>) => call(`/strava/callback?${new URLSearchParams(query)}`);
const status = async (token: string) =>
  (await call("/pair/status", { headers: { Authorization: `Bearer ${token}` } })).json() as Promise<{
    status: string;
    firstname?: string;
  }>;

const TOKENS = { access_token: "access-aaaa-1111", refresh_token: "refresh-bbbb-2222" };

/** Strava's token endpoint, answering `reply`; the requests it got are kept. */
function stravaToken(reply: () => Response) {
  const seen: { url: string; body: Record<string, unknown> }[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    seen.push({ url, body: JSON.parse(String(init?.body ?? "{}")) });
    return reply();
  });
  return seen;
}

const granted =
  (athleteId = 4242, firstname = "Thomas") =>
  () =>
    Response.json({
      token_type: "Bearer",
      expires_at: 1_800_000_000,
      expires_in: 21_600,
      ...TOKENS,
      athlete: { id: athleteId, firstname, lastname: "C" },
    });

afterEach(() => vi.restoreAllMocks());

describe("POST /connect", () => {
  it("links to Strava's mobile consent page from a phone, with the app's parameters and a fresh state", async () => {
    const { pair_code } = await pairBar();
    const url = await connect(pair_code);
    expect(`${url.origin}${url.pathname}`).toBe("https://www.strava.com/oauth/mobile/authorize");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: "12345",
      response_type: "code",
      redirect_uri: "https://stridebar.test/strava/callback",
      approval_prompt: "auto",
      scope: "read,activity:read_all",
    });
    expect(url.searchParams.get("state")).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const desktop = await connect(pair_code, DESKTOP);
    expect(desktop.pathname).toBe("/oauth/authorize");
    expect(desktop.searchParams.get("state")).not.toBe(url.searchParams.get("state"));
  });

  it("makes the state expire with the pair code", async () => {
    const { pair_code } = await pairBar();
    const url = await connect(pair_code);
    const row = await env.DB.prepare(
      "SELECT o.expires_at AS s, p.expires_at AS p FROM oauth_states o JOIN pair_codes p ON p.code = o.pair_code WHERE o.state = ?1",
    )
      .bind(url.searchParams.get("state"))
      .first<{ s: number; p: number }>();
    expect(row?.s).toBe(row?.p);
  });

  it("allows 20 codes an hour per IP", async () => {
    const { pair_code } = await pairBar();
    for (let i = 0; i < 20; i++) await connect(pair_code, IPHONE, "203.0.113.200");
    const res = await call("/connect", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", "CF-Connecting-IP": "203.0.113.200" },
      body: new URLSearchParams({ code: pair_code }),
    });
    expect(res.status).toBe(429);
  });
});

describe("GET /strava/callback", () => {
  it("trades the code, stores the tokens encrypted, links the bar and uses the pair code up", async () => {
    const bar = await pairBar();
    const state = await stateFor(bar.pair_code);
    const seen = stravaToken(granted());
    const logs = vi.spyOn(console, "info");

    const res = await callback({ state, code: "auth-code-xyz", scope: "read,activity:read_all" });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("All set: look at your BUSY Bar");

    expect(seen).toEqual([
      {
        url: "https://www.strava.com/oauth/token",
        body: {
          client_id: "12345",
          client_secret: "test-client-secret",
          code: "auth-code-xyz",
          grant_type: "authorization_code",
        },
      },
    ]);
    expect(await status(bar.device_token)).toEqual({ status: "linked", firstname: "Thomas" });

    const athlete = await env.DB.prepare("SELECT * FROM athletes WHERE athlete_id = 4242").first<
      Record<string, unknown>
    >();
    expect(athlete).toMatchObject({
      scope: "read,activity:read_all",
      firstname: "Thomas",
      expires_at: 1_800_000_000_000,
      version: 0,
    });
    const dump = JSON.stringify(
      (await env.DB.prepare("SELECT * FROM athletes, devices, oauth_states, pair_codes").all()).results,
    );
    expect(dump).not.toContain(TOKENS.access_token);
    expect(dump).not.toContain(TOKENS.refresh_token);
    expect(await openTokens(String(athlete?.enc_tokens), 4242, KEY)).toEqual(TOKENS);

    const device = await env.DB.prepare("SELECT athlete_id FROM devices WHERE device_hash = ?1")
      .bind(await sha256Hex(bar.device_token))
      .first();
    expect(device).toEqual({ athlete_id: 4242 });
    expect(await env.DB.prepare("SELECT * FROM pair_codes WHERE code = ?1").bind(bar.pair_code).first()).toBeNull();

    // Ids and outcomes only in the logs.
    const logged = JSON.stringify(logs.mock.calls);
    for (const secret of [TOKENS.access_token, TOKENS.refresh_token, "auth-code-xyz", state, bar.pair_code])
      expect(logged).not.toContain(secret);
  });

  it("serves a state once only", async () => {
    const bar = await pairBar();
    const state = await stateFor(bar.pair_code);
    stravaToken(granted());
    expect((await callback({ state, code: "c1", scope: "read,activity:read_all" })).status).toBe(200);
    const again = await callback({ state, code: "c1", scope: "read,activity:read_all" });
    expect(again.status).toBe(400);
    expect(await again.text()).toContain("This link has expired");
  });

  it("refuses an unknown state without calling Strava", async () => {
    const seen = stravaToken(granted());
    expect((await callback({ state: "nope", code: "c" })).status).toBe(400);
    expect((await callback({ code: "c" })).status).toBe(400);
    expect(seen).toEqual([]);
  });

  it("says when the person cancelled on Strava, and the bar keeps waiting", async () => {
    const bar = await pairBar();
    const state = await stateFor(bar.pair_code);
    const seen = stravaToken(granted());
    const res = await callback({ state, error: "access_denied" });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("Connection cancelled");
    expect(html).toContain(`href="/?code=${bar.pair_code}"`);
    expect(seen).toEqual([]);
    expect(await status(bar.device_token)).toEqual({ status: "pending" });
  });

  it("explains why the activities are needed when the person unticked them", async () => {
    const bar = await pairBar();
    const state = await stateFor(bar.pair_code);
    const seen = stravaToken(granted());
    const res = await callback({ state, code: "c", scope: "read" });
    expect(res.status).toBe(403);
    expect(await res.text()).toContain("needs your activities");
    expect(seen).toEqual([]);
    expect(await status(bar.device_token)).toEqual({ status: "pending" });
  });

  it("accepts activity:read without read_all", async () => {
    const bar = await pairBar();
    const state = await stateFor(bar.pair_code);
    stravaToken(granted(77, "Sam"));
    expect((await callback({ state, code: "c", scope: "read,activity:read" })).status).toBe(200);
    expect(await status(bar.device_token)).toEqual({ status: "linked", firstname: "Sam" });
  });

  it("shows the beta page when Strava's athlete limit is reached", async () => {
    const bar = await pairBar();
    const state = await stateFor(bar.pair_code);
    stravaToken(() => Response.json({ message: "Limit of connected athletes exceeded", errors: [] }, { status: 403 }));
    const res = await callback({ state, code: "c", scope: "read,activity:read_all" });
    expect(res.status).toBe(403);
    expect(await res.text()).toContain("Places are limited during the beta");
    expect(await status(bar.device_token)).toEqual({ status: "pending" });
  });

  it("says Strava did not answer on any other failure", async () => {
    const bar = await pairBar();
    const state = await stateFor(bar.pair_code);
    stravaToken(() => new Response("oops", { status: 500 }));
    const res = await callback({ state, code: "c", scope: "read,activity:read_all" });
    expect(res.status).toBe(502);
    expect(await res.text()).toContain("Strava did not answer");
  });

  it("does not spend the code once the bar's pair code has expired", async () => {
    const bar = await pairBar();
    const state = await stateFor(bar.pair_code);
    // The state outlives the pair code here only because the test moves the code's expiry.
    await env.DB.prepare("UPDATE pair_codes SET expires_at = 1 WHERE code = ?1").bind(bar.pair_code).run();
    const seen = stravaToken(granted());
    const res = await callback({ state, code: "c", scope: "read,activity:read_all" });
    expect(res.status).toBe(409);
    expect(await res.text()).toContain("code has changed");
    expect(seen).toEqual([]);
  });

  it("a second connection of the same athlete replaces the tokens and links the second bar too", async () => {
    const first = await pairBar();
    stravaToken(granted(9001, "Alex"));
    await callback({
      state: await stateFor(first.pair_code),
      code: "c",
      scope: "read,activity:read_all",
    });
    const before = await env.DB.prepare("SELECT enc_tokens FROM athletes WHERE athlete_id = 9001").first<{
      enc_tokens: string;
    }>();

    const second = await pairBar();
    await callback({
      state: await stateFor(second.pair_code),
      code: "c",
      scope: "read,activity:read_all",
    });
    const after = await env.DB.prepare("SELECT enc_tokens, version FROM athletes WHERE athlete_id = 9001").first<{
      enc_tokens: string;
      version: number;
    }>();
    expect(after?.version).toBe(1);
    // A fresh IV: the same tokens never encrypt to the same text.
    expect(after?.enc_tokens).not.toBe(before?.enc_tokens);
    expect(await status(first.device_token)).toEqual({ status: "linked", firstname: "Alex" });
    expect(await status(second.device_token)).toEqual({ status: "linked", firstname: "Alex" });
  });
});
