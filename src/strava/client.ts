// Calls to Strava's API on an athlete's behalf: a fresh access token, then their activities.
// Never logs a token; failures keep the HTTP status only.

import { TOKEN_URL } from "./oauth.ts";
import type { StravaActivity } from "./summary.ts";

const API = "https://www.strava.com/api/v3";

/** A token refreshed this long before it expires, so it does not expire mid-request. */
export const REFRESH_MARGIN_MS = 5 * 60_000;
/** Strava's largest page. */
export const PER_PAGE = 200;
/** Ten pages: 2000 activities in a year is plenty, and caps the requests one summary can cost. */
export const MAX_PAGES = 10;

export type StravaFailure =
  /** Strava's rate limit: 429. */
  | { type: "rate_limited" }
  /** The athlete revoked the app, or the refresh token no longer works. */
  | { type: "revoked" }
  | { type: "failed"; status: number };

export interface Refreshed {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
}

/** Trades the refresh token for a new access token. Strava hands out a new refresh token too: the old one stops working. */
export async function refreshTokens(
  clientId: string,
  clientSecret: string,
  refreshToken: string,
): Promise<Refreshed | StravaFailure> {
  let res: Response;
  try {
    res = await fetch(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: "refresh_token",
        refresh_token: refreshToken,
      }),
    });
  } catch {
    return { type: "failed", status: 0 };
  }
  if (res.status === 429) return { type: "rate_limited" };
  // A refresh token that was revoked or replaced: 400 or 401.
  if (res.status === 400 || res.status === 401) return { type: "revoked" };
  if (!res.ok) return { type: "failed", status: res.status };

  const body = (await res.json().catch(() => null)) as {
    access_token?: unknown;
    refresh_token?: unknown;
    expires_at?: unknown;
  } | null;
  if (
    typeof body?.access_token !== "string" ||
    typeof body.refresh_token !== "string" ||
    typeof body.expires_at !== "number"
  ) {
    return { type: "failed", status: res.status };
  }
  return { accessToken: body.access_token, refreshToken: body.refresh_token, expiresAt: body.expires_at * 1000 };
}

/**
 * Asks Strava whether the access token still works, with the cheapest call there is (the athlete's
 * own profile). True if it does; "revoked" if Strava refuses it, which is what a revoked app gets.
 */
export async function stillAuthorized(accessToken: string): Promise<true | StravaFailure> {
  let res: Response;
  try {
    res = await fetch(`${API}/athlete`, {
      headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
    });
  } catch {
    return { type: "failed", status: 0 };
  }
  if (res.status === 429) return { type: "rate_limited" };
  if (res.status === 401) return { type: "revoked" };
  if (!res.ok) return { type: "failed", status: res.status };
  return true;
}

/** Strava's usage against its limits, from the X-RateLimit headers, for the logs: "15min/day". */
export function rateUsage(res: Response): string | null {
  const usage = res.headers.get("X-ReadRateLimit-Usage") ?? res.headers.get("X-RateLimit-Usage");
  const limit = res.headers.get("X-ReadRateLimit-Limit") ?? res.headers.get("X-RateLimit-Limit");
  return usage === null ? null : `${usage} of ${limit ?? "?"}`;
}

async function page(accessToken: string, params: Record<string, string>): Promise<StravaActivity[] | StravaFailure> {
  let res: Response;
  try {
    res = await fetch(`${API}/athlete/activities?${new URLSearchParams(params)}`, {
      headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
    });
  } catch {
    return { type: "failed", status: 0 };
  }
  if (res.status === 429) {
    console.info(`strava: rate limited, usage ${rateUsage(res) ?? "unknown"}`);
    return { type: "rate_limited" };
  }
  if (res.status === 401) return { type: "revoked" };
  if (!res.ok) return { type: "failed", status: res.status };
  const body = (await res.json().catch(() => null)) as unknown;
  if (!Array.isArray(body)) return { type: "failed", status: res.status };
  return body.filter(isActivity);
}

function isActivity(value: unknown): value is StravaActivity {
  const a = value as Partial<StravaActivity> | null;
  return (
    typeof a?.id === "number" &&
    typeof a.distance === "number" &&
    typeof a.moving_time === "number" &&
    typeof a.start_date_local === "string" &&
    !Number.isNaN(Date.parse(a.start_date_local))
  );
}

export const isFailure = (value: unknown): value is StravaFailure =>
  typeof value === "object" && value !== null && !Array.isArray(value) && "type" in value;

/** Every activity that started after `afterSeconds` (epoch seconds), page by page. */
export async function activitiesAfter(
  accessToken: string,
  afterSeconds: number,
): Promise<StravaActivity[] | StravaFailure> {
  const all: StravaActivity[] = [];
  for (let n = 1; n <= MAX_PAGES; n++) {
    const got = await page(accessToken, { after: String(afterSeconds), per_page: String(PER_PAGE), page: String(n) });
    if (isFailure(got)) return got;
    all.push(...got.map(slim));
    if (got.length < PER_PAGE) break;
  }
  return all;
}

/** The newest activities that started before `beforeSeconds`: to find the last one when this year has none. */
export async function activitiesBefore(
  accessToken: string,
  beforeSeconds: number,
): Promise<StravaActivity[] | StravaFailure> {
  const got = await page(accessToken, { before: String(beforeSeconds), per_page: "50" });
  return isFailure(got) ? got : got.map(slim);
}

/** Only the fields used: an activity from Strava carries a map and much more. */
function slim(a: StravaActivity): StravaActivity {
  return {
    id: a.id,
    sport_type: a.sport_type,
    type: a.type,
    distance: a.distance,
    moving_time: a.moving_time,
    total_elevation_gain: typeof a.total_elevation_gain === "number" ? a.total_elevation_gain : 0,
    start_date_local: a.start_date_local,
    utc_offset: a.utc_offset,
    pr_count: a.pr_count,
    achievement_count: a.achievement_count,
    kudos_count: a.kudos_count,
  };
}
