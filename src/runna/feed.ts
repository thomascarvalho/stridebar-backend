// The athlete's Runna calendar: fetched at most once an hour, cached in D1, shown as a plan in the summary.

import type { Env } from "../env.ts";
import { getPlanCache, getRunnaUrl, storePlanCache } from "../store/db.ts";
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
      // Not "error": the Workers runtime refuses it. A redirect is answered as it is, and refused below.
      redirect: "manual",
    });
    if (res.status === 304) return { type: "not_modified" };
    if (res.status >= 300 && res.status < 400) return { type: "failed", status: res.status };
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

/**
 * What the plan cache holds in place of a plan when there is none to keep, so the feed is still read
 * at most once an hour: Runna no longer shares the calendar (403, 404, 410), or the feed failed or
 * could not be read and no plan was cached before. Neither holds a workout.
 */
export const GONE_MARK = '{"gone":true}';
export const FAILED_MARK = '{"failed":true}';

/** What a cached row holds: a plan's feed, a feed Runna no longer shares, or one that failed. */
export function cachedFeed(json: string): PlanFeed | "gone" | "failed" {
  try {
    const value = JSON.parse(json) as Partial<PlanFeed> & { gone?: boolean };
    if (value.gone === true) return "gone";
    return Array.isArray(value.workouts) ? (value as PlanFeed) : "failed";
  } catch {
    return "failed";
  }
}

function view(json: string, now: number): Plan | null {
  const feed = cachedFeed(json);
  if (typeof feed === "string") return null;
  try {
    return planView(feed, now);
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

    // A feed that fails or cannot be read keeps the cache as it is, or a mark if there was none, for
    // another hour: no retry storm.
    const stale = async (outcome: string): Promise<Plan | null> => {
      console.info(`runna: athlete ${athleteId}, ${outcome}`);
      const json = cache?.json ?? FAILED_MARK;
      await storePlanCache(env.DB, athleteId, json, cache?.etag ?? null, now + PLAN_TTL_MS);
      return view(json, now);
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
      // The plan goes; the mark stays an hour, so a gone feed is not asked again on every summary.
      console.info(`runna: athlete ${athleteId}, feed gone (HTTP ${res.status})`);
      await storePlanCache(env.DB, athleteId, GONE_MARK, null, now + PLAN_TTL_MS);
      return null;
    }
    return stale("feed failed");
  } catch {
    console.error(`runna: athlete ${athleteId}, plan failed`);
    return null;
  }
}
