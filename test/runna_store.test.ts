import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import {
  cleanup,
  createOAuthState,
  createSession,
  deleteSession,
  forgetAthlete,
  getPlanCache,
  getRunnaUrl,
  linkedBars,
  sessionAthlete,
  setRunnaUrl,
  storePlanCache,
  takeOAuthState,
  expirePlanCache,
  deletePlanCache,
} from "../src/store/db.ts";

const db = env.DB;

async function addAthlete(id: number): Promise<void> {
  await db
    .prepare(
      "INSERT INTO athletes (athlete_id, enc_tokens, expires_at, scope, firstname, created_at) VALUES (?1, 'x', 0, 'read', 'Test', 0)",
    )
    .bind(id)
    .run();
}

describe("sessions", () => {
  it("are found before expiresAt, not at it", async () => {
    await createSession(db, "hash-a", 1001, 5000);
    expect(await sessionAthlete(db, "hash-a", 4999)).toBe(1001);
    expect(await sessionAthlete(db, "hash-a", 5000)).toBeNull();
    expect(await sessionAthlete(db, "unknown", 0)).toBeNull();
  });

  it("end with deleteSession", async () => {
    await createSession(db, "hash-b", 1002, 5000);
    await deleteSession(db, "hash-b");
    expect(await sessionAthlete(db, "hash-b", 0)).toBeNull();
  });

  it("are deleted by cleanup once expired", async () => {
    await createSession(db, "hash-old", 1003, 100);
    await createSession(db, "hash-live", 1003, 9000);
    await cleanup(db, 200);
    expect(await sessionAthlete(db, "hash-old", 0)).toBeNull();
    expect(await sessionAthlete(db, "hash-live", 0)).toBe(1003);
  });
});

describe("oauth states", () => {
  it("tell a sign-in from a pairing", async () => {
    await createOAuthState(db, "s-signin", "", 5000, "signin");
    await createOAuthState(db, "s-pair", "ABC234", 5000);
    expect(await takeOAuthState(db, "s-signin", 0)).toEqual({ kind: "signin", pairCode: "" });
    expect(await takeOAuthState(db, "s-pair", 0)).toEqual({ kind: "pair", pairCode: "ABC234" });
    expect(await takeOAuthState(db, "s-pair", 0)).toBeNull();
  });
});

describe("runna url and plan cache", () => {
  it("stores and clears the sealed url", async () => {
    await addAthlete(2001);
    expect(await getRunnaUrl(db, 2001)).toBeNull();
    await setRunnaUrl(db, 2001, "v1.a.b");
    expect(await getRunnaUrl(db, 2001)).toBe("v1.a.b");
    await setRunnaUrl(db, 2001, null);
    expect(await getRunnaUrl(db, 2001)).toBeNull();
  });

  it("caches a plan, expires it and deletes it", async () => {
    await storePlanCache(db, 2002, "{}", "etag1", 5000);
    expect(await getPlanCache(db, 2002)).toEqual({ json: "{}", etag: "etag1", expiresAt: 5000 });
    await storePlanCache(db, 2002, "[]", null, 6000);
    expect(await getPlanCache(db, 2002)).toEqual({ json: "[]", etag: null, expiresAt: 6000 });
    await expirePlanCache(db, 2002);
    expect((await getPlanCache(db, 2002))?.expiresAt).toBe(0);
    await deletePlanCache(db, 2002);
    expect(await getPlanCache(db, 2002)).toBeNull();
  });

  it("keeps stale plans on cleanup", async () => {
    await storePlanCache(db, 2003, "{}", null, 100);
    await cleanup(db, 200);
    expect(await getPlanCache(db, 2003)).not.toBeNull();
  });
});

describe("athletes", () => {
  it("count their linked bars", async () => {
    await addAthlete(3001);
    expect(await linkedBars(db, 3001)).toBe(0);
    await db
      .prepare("INSERT INTO devices (device_hash, athlete_id, created_at, last_seen_at) VALUES ('d1', 3001, 0, 0)")
      .run();
    expect(await linkedBars(db, 3001)).toBe(1);
  });

  it("forgetAthlete deletes their sessions and plan cache", async () => {
    await addAthlete(3002);
    await createSession(db, "hash-f", 3002, 9000);
    await storePlanCache(db, 3002, "{}", null, 9000);
    await forgetAthlete(db, 3002);
    expect(await sessionAthlete(db, "hash-f", 0)).toBeNull();
    expect(await getPlanCache(db, 3002)).toBeNull();
  });
});
