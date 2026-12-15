// The athlete's Runna calendar: fetched at most once an hour, cached in D1, shown as a plan in the summary.

import type { Env } from "../env.ts";
import { deletePlanCache, getPlanCache, getRunnaUrl, storePlanCache } from "../store/db.ts";
import { openSecret } from "../store/crypto.ts";
import { decodeFeed, type Plan, type PlanFeed, parseRunnaFeed, planView } from "./plan.ts";

/** The only address we accept, and fetch: Runna's calendar feed. */
export const RUNNA_URL = /^https:\/\/cal\.runna\.com\/[0-9a-f]{16,64}\.ics$/i;
/** The feed is read at most this often per athlete. */
export const PLAN_TTL_MS = 3_600_000;
export const MAX_FEED_BYTES = 1_000_000;

export type FeedResult =
  | { type: "ok"; text: string; etag: string | null }
  | { type: "not_modified" }
  | { type: "gone"; status: number }
  | { type: "failed"; status: number };

/** One conditional GET of the feed. Never throws: a network error or a timeout is `failed` (status 0). */
export async function fetchFeed(url: string, etag: string | null): Promise<FeedResult> {
  try {
    const res = await fetch(url, {
      headers: etag === null ? {} : { "If-None-Match": etag },
      signal: AbortSignal.timeout(5000),
      redirect: "error",
    });
    if (res.status === 304) return { type: "not_modified" };
    if (res.status === 403 || res.status === 404 || res.status === 410) return { type: "gone", status: res.status };
    if (!res.ok) return { type: "failed", status: res.status };
    const declared = Number(res.headers.get("Content-Length"));
    if (declared > MAX_FEED_BYTES) return { type: "failed", status: res.status };
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length > MAX_FEED_BYTES) return { type: "failed", status: res.status };
    return { type: "ok", text: decodeFeed(bytes), etag: res.headers.get("ETag") };
  } catch {
    return { type: "failed", status: 0 };
  }
}

function view(json: string, now: number): Plan | null {
  try {
    return planView(JSON.parse(json) as PlanFeed, now);
  } catch {
    return null;
  }
}

/** The athlete's plan, or null: no URL, a feed gone or unreadable. Never throws: Runna can not fail a summary. */
export async function currentPlan(env: Env, athleteId: number, now: number): Promise<Plan | null> {
  try {
    const sealed = await getRunnaUrl(env.DB, athleteId);
    if (sealed === null) return null;
    const cache = await getPlanCache(env.DB, athleteId);
    if (cache !== null && cache.expiresAt > now) return view(cache.json, now);

    if (env.TOKEN_ENC_KEY === undefined) {
      console.error(`runna: athlete ${athleteId}, no encryption key`);
      return null;
    }
    let url: string;
    try {
      url = await openSecret(sealed, athleteId, env.TOKEN_ENC_KEY);
    } catch {
      console.error(`runna: athlete ${athleteId}, URL cannot be opened`);
      return null;
    }

    if (!RUNNA_URL.test(url)) {
      console.error(`runna: athlete ${athleteId}, URL is not a Runna feed`);
      return null;
    }

    // A feed that fails or cannot be read keeps the cache as it is, for another hour: no retry storm.
    const stale = async (outcome: string): Promise<Plan | null> => {
      console.info(`runna: athlete ${athleteId}, ${outcome}`);
      if (cache === null) return null;
      await storePlanCache(env.DB, athleteId, cache.json, cache.etag, now + PLAN_TTL_MS);
      return view(cache.json, now);
    };

    const res = await fetchFeed(url, cache?.etag ?? null);
    if (res.type === "ok") {
      const feed = parseRunnaFeed(res.text);
      if (feed === null) return stale("feed unreadable");
      const json = JSON.stringify(feed);
      await storePlanCache(env.DB, athleteId, json, res.etag, now + PLAN_TTL_MS);
      return view(json, now);
    }
    if (res.type === "not_modified" && cache !== null) {
      await storePlanCache(env.DB, athleteId, cache.json, cache.etag, now + PLAN_TTL_MS);
      return view(cache.json, now);
    }
    if (res.type === "gone") {
      console.info(`runna: athlete ${athleteId}, feed gone (HTTP ${res.status})`);
      await deletePlanCache(env.DB, athleteId);
      return null;
    }
    return stale("feed failed");
  } catch {
    console.error(`runna: athlete ${athleteId}, plan failed`);
    return null;
  }
}
