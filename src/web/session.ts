// The settings pages' session: a random token in a cookie, its SHA-256 only in D1. An hour long,
// opened by signing in with Strava (or by pairing a bar), closed by signing out.

import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { Env } from "../env.ts";
import { base64url, randomBytes, sameSecret, sha256Hex } from "../store/crypto.ts";
import { createSession, deleteSession, sessionAthlete } from "../store/db.ts";

type C = Context<{ Bindings: Env }>;

/** `__Host-`: Secure, Path=/ and no Domain, so no other origin, not even a subdomain, can set it. */
export const SESSION_COOKIE = "__Host-sid";
export const SESSION_TTL_MS = 3_600_000;

/**
 * Binds an OAuth state to the browser that asked for it: set with the link to Strava, checked by the
 * callback before it opens a session. Without it, someone could send a person their own callback
 * link and sign that person in to their account (login CSRF).
 */
export const OAUTH_COOKIE = "__Host-oauth";
const OAUTH_TTL_S = 600;

/** A token as we make them: 32 bytes, base64url. Anything else is not worth a query. */
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

const cookieOptions = { path: "/", secure: true, httpOnly: true, sameSite: "Lax" } as const;

/** Opens a session for the athlete; a session the browser already had is closed first (no fixation). */
export async function openSession(c: C, athleteId: number, now: number): Promise<void> {
  const previous = getCookie(c, SESSION_COOKIE);
  if (previous !== undefined && TOKEN.test(previous)) await deleteSession(c.env.DB, await sha256Hex(previous));
  const token = base64url(randomBytes(32));
  await createSession(c.env.DB, await sha256Hex(token), athleteId, now + SESSION_TTL_MS);
  setCookie(c, SESSION_COOKIE, token, { ...cookieOptions, maxAge: SESSION_TTL_MS / 1000 });
}

/** The athlete of the browser's live session, or null. */
export async function sessionOf(c: C, now: number): Promise<number | null> {
  const token = getCookie(c, SESSION_COOKIE);
  if (token === undefined || !TOKEN.test(token)) return null;
  return sessionAthlete(c.env.DB, await sha256Hex(token), now);
}

/** Deletes the session and expires its cookie. */
export async function closeSession(c: C): Promise<void> {
  const token = getCookie(c, SESSION_COOKIE);
  if (token !== undefined && TOKEN.test(token)) await deleteSession(c.env.DB, await sha256Hex(token));
  deleteCookie(c, SESSION_COOKIE, cookieOptions);
}

/**
 * A form posted from our own pages. Our pages are served with `Referrer-Policy: no-referrer`, so a
 * browser posts their forms with `Origin: null`: `Sec-Fetch-Site: same-origin` is what says the form
 * was ours. Without it, the `Origin` must be exactly ours. A cross-site `Sec-Fetch-Site`, or
 * `Origin: null` alone, or no header at all, counts as foreign.
 */
export function sameOrigin(c: C): boolean {
  const site = c.req.header("Sec-Fetch-Site");
  if (site === "same-origin") return true;
  if (site !== undefined && site !== "none") return false;
  const origin = c.req.header("Origin");
  return origin !== undefined && origin === new URL(c.env.BASE_URL).origin;
}

/** Remembers in the browser the state of the link to Strava it was just given. */
export function bindOAuthState(c: C, state: string): void {
  setCookie(c, OAUTH_COOKIE, state, { ...cookieOptions, maxAge: OAUTH_TTL_S });
}

/** Whether this browser is the one the state was given to. The cookie is used up either way. */
export async function ownsOAuthState(c: C, state: string): Promise<boolean> {
  const bound = getCookie(c, OAUTH_COOKIE);
  if (bound !== undefined) deleteCookie(c, OAUTH_COOKIE, cookieOptions);
  return bound !== undefined && state !== "" && (await sameSecret(bound, state));
}
