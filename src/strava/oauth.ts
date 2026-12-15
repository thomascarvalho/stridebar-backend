// Strava's OAuth: where to send the person, and trading the code it gives back for tokens.
// https://developers.strava.com/docs/authentication/

import type { Env } from "../env.ts";

const AUTHORIZE = "https://www.strava.com/oauth/authorize";
/** The same page, which hands over to the Strava app on a phone that has it. */
const AUTHORIZE_MOBILE = "https://www.strava.com/oauth/mobile/authorize";
export const TOKEN_URL = "https://www.strava.com/oauth/token";
/** Replaces /oauth/deauthorize, which stops working in June 2027. */
export const REVOKE_URL = "https://www.strava.com/oauth/revoke";

/** `read` for the first name, `activity:read_all` so that private activities count too. */
export const SCOPE = "read,activity:read_all";

/** The callback Strava sends the person back to; its domain is the app's Authorization Callback Domain. */
export function callbackUrl(env: Env): string {
  return `${env.BASE_URL}/strava/callback`;
}

/** A phone, to which Strava's mobile page fits better. */
export function isMobile(userAgent: string | undefined): boolean {
  return /Android|iPhone|iPad|iPod|Mobile/i.test(userAgent ?? "");
}

export function authorizeUrl(env: Env, clientId: string, state: string, mobile: boolean): string {
  const params = new URLSearchParams({
    client_id: clientId,
    response_type: "code",
    redirect_uri: callbackUrl(env),
    approval_prompt: "auto",
    scope: SCOPE,
    state,
  });
  return `${mobile ? AUTHORIZE_MOBILE : AUTHORIZE}?${params}`;
}

/** Whether the scope the person accepted lets the app read activities. */
export function canReadActivities(scope: string): boolean {
  return scope.split(",").some((s) => s.trim() === "activity:read" || s.trim() === "activity:read_all");
}

export type Exchange =
  | { type: "ok"; athleteId: number; firstname: string; accessToken: string; refreshToken: string; expiresAt: number }
  /** Strava's cap on connected athletes, until the app is reviewed. */
  | { type: "athlete_limit" }
  | { type: "failed"; status: number };

/**
 * Trades an authorization code for tokens (grant_type=authorization_code). Never logs the code
 * or the tokens; a failure keeps the status only.
 */
export async function exchangeCode(clientId: string, clientSecret: string, code: string): Promise<Exchange> {
  let res: Response;
  try {
    res = await fetch(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        client_id: clientId,
        client_secret: clientSecret,
        code,
        grant_type: "authorization_code",
      }),
    });
  } catch {
    return { type: "failed", status: 0 };
  }

  const text = await res.text();
  if (res.status === 403 && /limit/i.test(text) && /athlete/i.test(text)) return { type: "athlete_limit" };
  if (!res.ok) return { type: "failed", status: res.status };

  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return { type: "failed", status: res.status };
  }
  const b = body as {
    access_token?: unknown;
    refresh_token?: unknown;
    expires_at?: unknown;
    athlete?: { id?: unknown; firstname?: unknown };
  };
  if (
    typeof b.access_token !== "string" ||
    typeof b.refresh_token !== "string" ||
    typeof b.expires_at !== "number" ||
    typeof b.athlete?.id !== "number"
  ) {
    return { type: "failed", status: res.status };
  }
  const firstname = typeof b.athlete.firstname === "string" ? b.athlete.firstname.trim().slice(0, 40) : "";
  return {
    type: "ok",
    athleteId: b.athlete.id,
    firstname,
    accessToken: b.access_token,
    refreshToken: b.refresh_token,
    // Strava counts in seconds.
    expiresAt: b.expires_at * 1000,
  };
}

/**
 * Revokes the app's access for an athlete: revoking the refresh token revokes its access token
 * too. Strava answers 200 whether or not it knew the token; a 503 is worth one more try. True when
 * Strava confirmed.
 */
/**
 * What a revocation came to: done, refused (the token no longer works: the access is already gone),
 * or Strava could not be reached, after one more try on a 503 or a network error.
 */
export type Revocation = "revoked" | "refused" | "unavailable";

export async function revokeToken(clientId: string, clientSecret: string, token: string): Promise<Revocation> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(REVOKE_URL, {
        method: "POST",
        headers: {
          Authorization: `Basic ${btoa(`${clientId}:${clientSecret}`)}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({ token, token_type_hint: "refresh_token" }),
      });
      if (res.ok) return "revoked";
      if (res.status !== 503) {
        console.error(`revoke: HTTP ${res.status}`);
        return "refused";
      }
    } catch {
      // Network: one more try.
    }
  }
  console.error("revoke: Strava unavailable");
  return "unavailable";
}
