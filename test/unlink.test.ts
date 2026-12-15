import { env, exports } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { hourly } from "../src/cron.ts";
import { openSecret, sealTokens, sha256Hex } from "../src/store/crypto.ts";
import { linkAthlete } from "../src/store/db.ts";
import { queueRevocation } from "../src/store/forget.ts";

const BASE = "https://stridebar.test";
const KEY = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=";
const call = (path: string, init: RequestInit = {}) => exports.default.fetch(new Request(`${BASE}${path}`, init));
const unlink = (token: string) =>
  call("/bar/device", { method: "DELETE", headers: { Authorization: `Bearer ${token}` } });

let ip = 0;
let seq = 700;
async function bar() {
  const res = await call("/pair", { method: "POST", headers: { "CF-Connecting-IP": `198.19.0.${++ip}` } });
  return (await res.json()) as { device_token: string; pair_code: string };
}

async function athlete(createdAt = Date.now()) {
  const athleteId = ++seq;
  await env.DB.prepare(
    "INSERT INTO athletes (athlete_id, enc_tokens, expires_at, scope, firstname, created_at) VALUES (?1, ?2, ?3, 'read', 'T', ?4)",
  )
    .bind(
      athleteId,
      await sealTokens({ access_token: `access-${athleteId}`, refresh_token: `refresh-${athleteId}` }, athleteId, KEY),
      Date.now() + 3_600_000,
      createdAt,
    )
    .run();
  return athleteId;
}

async function link(token: string, athleteId: number) {
  await env.DB.prepare("UPDATE devices SET athlete_id = ?1 WHERE device_hash = ?2")
    .bind(athleteId, await sha256Hex(token))
    .run();
}

/** Strava's revoke endpoint answering `statuses` in turn; the requests are kept. */
function stravaRevoke(...statuses: number[]) {
  const seen: { url: string; auth: string | null; body: string }[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    seen.push({
      url: String(input instanceof Request ? input.url : input),
      auth: new Headers(init?.headers).get("Authorization"),
      body: String(init?.body),
    });
    return new Response(null, { status: statuses[seen.length - 1] ?? 200 });
  });
  return seen;
}

const exists = async (sql: string, value: number | string) => (await env.DB.prepare(sql).bind(value).first()) !== null;

afterEach(() => vi.restoreAllMocks());

describe("DELETE /bar/device", () => {
  it("answers 401 for a bar it does not know", async () => {
    expect((await unlink("u".repeat(43))).status).toBe(401);
    expect((await call("/bar/device", { method: "DELETE" })).status).toBe(401);
  });

  it("deletes a bar that was still pairing, and its code", async () => {
    const b = await bar();
    expect((await unlink(b.device_token)).status).toBe(204);
    expect(await exists("SELECT 1 FROM pair_codes WHERE code = ?1", b.pair_code)).toBe(false);
    expect((await call("/pair/status", { headers: { Authorization: `Bearer ${b.device_token}` } })).status).toBe(401);
    expect((await unlink(b.device_token)).status).toBe(401);
  });

  it("keeps the athlete while another bar is linked to them", async () => {
    const id = await athlete();
    const [one, two] = [await bar(), await bar()];
    await link(one.device_token, id);
    await link(two.device_token, id);
    const seen = stravaRevoke();

    expect((await unlink(one.device_token)).status).toBe(204);
    expect(seen).toEqual([]);
    expect(await exists("SELECT 1 FROM athletes WHERE athlete_id = ?1", id)).toBe(true);
    expect((await call("/pair/status", { headers: { Authorization: `Bearer ${two.device_token}` } })).status).toBe(200);
  });

  it("with the last bar, revokes the access on Strava and forgets the athlete", async () => {
    const id = await athlete();
    const b = await bar();
    await link(b.device_token, id);
    await env.DB.prepare("INSERT INTO summaries (athlete_id, sport, json, expires_at) VALUES (?1, 'run', '{}', ?2)")
      .bind(id, Date.now() + 60_000)
      .run();
    const seen = stravaRevoke(200);

    expect((await unlink(b.device_token)).status).toBe(204);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.url).toBe("https://www.strava.com/oauth/revoke");
    expect(seen[0]?.auth).toBe(`Basic ${btoa("12345:test-client-secret")}`);
    expect(Object.fromEntries(new URLSearchParams(seen[0]?.body))).toEqual({
      token: `refresh-${id}`,
      token_type_hint: "refresh_token",
    });
    for (const table of ["athletes", "summaries"])
      expect(await exists(`SELECT 1 FROM ${table} WHERE athlete_id = ?1`, id)).toBe(false);
  });

  it("tries once more on a 503, and forgets the athlete even if Strava stays down", async () => {
    const retried = await athlete();
    const b1 = await bar();
    await link(b1.device_token, retried);
    const seen = stravaRevoke(503, 200);
    expect((await unlink(b1.device_token)).status).toBe(204);
    expect(seen).toHaveLength(2);

    vi.restoreAllMocks();
    const down = await athlete();
    const b2 = await bar();
    await link(b2.device_token, down);
    const again = stravaRevoke(503, 503, 503);
    expect((await unlink(b2.device_token)).status).toBe(204);
    expect(again).toHaveLength(2);
    expect(await exists("SELECT 1 FROM athletes WHERE athlete_id = ?1", down)).toBe(false);
  });
});

describe("the hourly cron", () => {
  it("deletes bars that never paired after a day, and revokes and forgets athletes left without a bar", async () => {
    const now = Date.now();
    const old = await bar();
    const fresh = await bar();
    await env.DB.prepare("UPDATE devices SET created_at = ?1 WHERE device_hash = ?2")
      .bind(now - 25 * 3_600_000, await sha256Hex(old.device_token))
      .run();

    const orphan = await athlete(now - 2 * 86_400_000);
    const recentOrphan = await athlete(now);
    const kept = await athlete(now - 2 * 86_400_000);
    const linked = await bar();
    await link(linked.device_token, kept);
    const seen = stravaRevoke();

    await hourly(env, now);
    expect(await exists("SELECT 1 FROM devices WHERE device_hash = ?1", await sha256Hex(old.device_token))).toBe(false);
    expect(await exists("SELECT 1 FROM devices WHERE device_hash = ?1", await sha256Hex(fresh.device_token))).toBe(
      true,
    );
    expect(await exists("SELECT 1 FROM athletes WHERE athlete_id = ?1", orphan)).toBe(false);
    expect(await exists("SELECT 1 FROM athletes WHERE athlete_id = ?1", recentOrphan)).toBe(true);
    expect(await exists("SELECT 1 FROM athletes WHERE athlete_id = ?1", kept)).toBe(true);
    expect(seen.map((s) => new URLSearchParams(s.body).get("token"))).toContain(`refresh-${orphan}`);
  });
});

describe("a revocation Strava could not take", () => {
  const pending = (id: number) =>
    env.DB.prepare(
      "SELECT enc_token AS encToken, attempts, created_at AS createdAt FROM pending_revocations WHERE athlete_id = ?1",
    )
      .bind(id)
      .first<{ encToken: string; attempts: number; createdAt: number }>();

  it("is kept, sealed, and the hourly cron tries it again until it goes through", async () => {
    const id = await athlete();
    const b = await bar();
    await link(b.device_token, id);
    stravaRevoke(503, 503);
    expect((await unlink(b.device_token)).status).toBe(204);
    expect(await exists("SELECT 1 FROM athletes WHERE athlete_id = ?1", id)).toBe(false);
    const row = await pending(id);
    expect(row).not.toBeNull();
    expect(row?.encToken).not.toContain(`refresh-${id}`);
    expect(await openSecret(row?.encToken ?? "", id, KEY)).toBe(`refresh-${id}`);

    // Strava still down at the next run: kept, one more attempt counted.
    vi.restoreAllMocks();
    stravaRevoke(503, 503, 503, 503);
    await hourly(env, Date.now());
    expect((await pending(id))?.attempts).toBe(1);

    // Back up: revoked, and the row goes.
    vi.restoreAllMocks();
    const seen = stravaRevoke(200, 200, 200, 200);
    await hourly(env, Date.now());
    expect(seen.map((s) => new URLSearchParams(s.body).get("token"))).toContain(`refresh-${id}`);
    expect(await pending(id)).toBeNull();
  });

  it("is not kept when Strava refuses the token: the access is already gone", async () => {
    const id = await athlete();
    const b = await bar();
    await link(b.device_token, id);
    stravaRevoke(400);
    expect((await unlink(b.device_token)).status).toBe(204);
    expect(await pending(id)).toBeNull();
  });

  it("is given up after 7 days, and dropped when the athlete pairs a bar again", async () => {
    const now = Date.now();
    const old = ++seq;
    await queueRevocation(env, old, "refresh-old", now - 8 * 86_400_000);
    const seen = stravaRevoke(200, 200, 200, 200);
    await hourly(env, now);
    expect(await pending(old)).toBeNull();
    expect(seen.map((s) => new URLSearchParams(s.body).get("token"))).not.toContain("refresh-old");

    // Paired again: revoking the old token later would cut the new access.
    const back = ++seq;
    await queueRevocation(env, back, "refresh-back", now);
    const b = await bar();
    const linked = await linkAthlete(
      env.DB,
      {
        athleteId: back,
        encTokens: await sealTokens({ access_token: "a", refresh_token: "r" }, back, KEY),
        expiresAt: now + 3_600_000,
        scope: "read",
        firstname: "T",
      },
      b.pair_code,
      now,
    );
    expect(linked).toBe(true);
    expect(await pending(back)).toBeNull();
  });
});
