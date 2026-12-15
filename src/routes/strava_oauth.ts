// Where Strava sends the person back after its consent page. A pairing state: the code is traded
// for tokens, the tokens are encrypted and the bar is linked to the athlete. A sign-in state: the
// athlete must already have a bar; their tokens are renewed and a settings session opens.

import { type Context, Hono } from "hono";
import type { Env } from "../env.ts";
import { canReadActivities, exchangeCode } from "../strava/oauth.ts";
import { revokeOrQueue } from "../store/forget.ts";
import { sealTokens } from "../store/crypto.ts";
import { getAthlete, linkAthlete, linkedBars, livePairCode, takeOAuthState, updateTokens } from "../store/db.ts";
import { donePage, messagePage, page } from "../web/html.ts";
import { LANG, TEXTS } from "../web/i18n.ts";
import { openSession, ownsOAuthState } from "../web/session.ts";

type Status = 200 | 400 | 403 | 409 | 502 | 503;

export const stravaOAuth = new Hono<{ Bindings: Env }>();

stravaOAuth.get("/strava/callback", async (c) => {
  const lang = LANG;
  const t = TEXTS[lang];
  const show = (title: string, line: string, status: Status, again: string | null = "/") =>
    c.html(page(lang, t, messagePage(t, title, line, again)), status);

  const now = Date.now();
  const state = c.req.query("state") ?? "";
  // Taken first, whatever comes next: a state never serves twice.
  const taken = state === "" ? null : await takeOAuthState(c.env.DB, state, now);
  // Used up whatever comes next too; a state given to another browser opens no session.
  const owned = await ownsOAuthState(c, state);
  if (taken === null) return show(t.badStateTitle, t.badState, 400);
  if (taken.kind === "signin") return signIn(c, owned, now);
  const code = taken.pairCode;

  const again = `/?code=${code}`;
  if (c.req.query("error") !== undefined) return show(t.cancelledTitle, t.cancelled, 200, again);

  const scope = c.req.query("scope") ?? "";
  if (!canReadActivities(scope)) return show(t.scopeTitle, t.scope, 403, again);

  // Before spending the authorization code: the bar may have moved on to a new code.
  if ((await livePairCode(c.env.DB, code, now)) === null) return show(t.codeExpiredTitle, t.codeExpired, 409);

  const { STRAVA_CLIENT_ID: clientId, STRAVA_CLIENT_SECRET: secret, TOKEN_ENC_KEY: key } = c.env;
  const authCode = c.req.query("code") ?? "";
  if (!clientId || !secret || !key) return show(t.title, t.notConfigured, 503, null);
  if (authCode === "") return show(t.stravaErrorTitle, t.stravaError, 502, again);

  const exchange = await exchangeCode(clientId, secret, authCode);
  if (exchange.type === "athlete_limit") {
    console.info("oauth: connected athlete limit reached");
    return show(t.betaTitle, t.beta, 403, null);
  }
  if (exchange.type === "failed") {
    console.error(`oauth: token exchange failed, HTTP ${exchange.status}`);
    return show(t.stravaErrorTitle, t.stravaError, 502, again);
  }

  const encTokens = await sealTokens(
    { access_token: exchange.accessToken, refresh_token: exchange.refreshToken },
    exchange.athleteId,
    key,
  );
  const linked = await linkAthlete(
    c.env.DB,
    { athleteId: exchange.athleteId, encTokens, expiresAt: exchange.expiresAt, scope, firstname: exchange.firstname },
    code,
    Date.now(),
  );
  if (!linked) return show(t.codeExpiredTitle, t.codeExpired, 409);

  // A callback link opened in another browser still pairs the bar, but signs nobody in there.
  if (owned) await openSession(c, exchange.athleteId, Date.now());
  console.info(`oauth: athlete ${exchange.athleteId} linked`);
  return c.html(page(lang, t, donePage(t)), 200);
});

/** The sign-in branch of the callback, once its state was taken. */
async function signIn(c: Context<{ Bindings: Env }>, owned: boolean, now: number): Promise<Response> {
  const lang = LANG;
  const t = TEXTS[lang];
  const again = "/settings";
  const show = (title: string, line: string, status: Status, back: string | null = again) =>
    c.html(page(lang, t, messagePage(t, title, line, back)), status);

  // Someone else's sign-in link, sent to this browser: no account switch behind the person's back.
  if (!owned) return show(t.signInExpiredTitle, t.signInExpired, 400);
  if (c.req.query("error") !== undefined) return show(t.cancelledTitle, t.cancelled, 200);
  const scope = c.req.query("scope") ?? "";
  if (!canReadActivities(scope)) return show(t.scopeTitle, t.scope, 403);

  const { STRAVA_CLIENT_ID: clientId, STRAVA_CLIENT_SECRET: secret, TOKEN_ENC_KEY: key } = c.env;
  const authCode = c.req.query("code") ?? "";
  if (!clientId || !secret || !key) return show(t.title, t.notConfigured, 503, null);
  if (authCode === "") return show(t.stravaErrorTitle, t.stravaError, 502);

  const exchange = await exchangeCode(clientId, secret, authCode);
  if (exchange.type === "athlete_limit") {
    console.info("signin: connected athlete limit reached");
    return show(t.pairFirstTitle, t.pairFirst, 200, "/");
  }
  if (exchange.type === "failed") {
    console.error(`signin: token exchange failed, HTTP ${exchange.status}`);
    return show(t.stravaErrorTitle, t.stravaError, 502);
  }

  const row = await getAthlete(c.env.DB, exchange.athleteId);
  if (row === null || (await linkedBars(c.env.DB, exchange.athleteId)) === 0) {
    // The exchange just authorized Stride Bar for them on Strava: undo it, keep nothing (but the
    // revocation itself, sealed, if Strava cannot take it now: it holds one of the app's slots).
    c.executionCtx.waitUntil(revokeOrQueue(c.env, exchange.athleteId, exchange.refreshToken, now));
    console.info(`signin: athlete ${exchange.athleteId} has no bar`);
    return show(t.pairFirstTitle, t.pairFirst, 200, "/");
  }

  const encTokens = await sealTokens(
    { access_token: exchange.accessToken, refresh_token: exchange.refreshToken },
    exchange.athleteId,
    key,
  );
  // False when a summary refreshed the tokens meanwhile. This exchange may have made the stored
  // refresh token stale, so the fresh pair must land: once more on the row as it is now.
  if (!(await updateTokens(c.env.DB, exchange.athleteId, row.version, encTokens, exchange.expiresAt))) {
    const current = await getAthlete(c.env.DB, exchange.athleteId);
    if (current === null) {
      // Forgotten meanwhile (revoked, or its last bar unlinked): as for an athlete it does not know.
      c.executionCtx.waitUntil(revokeOrQueue(c.env, exchange.athleteId, exchange.refreshToken, now));
      console.info(`signin: athlete ${exchange.athleteId} forgotten during sign-in`);
      return show(t.pairFirstTitle, t.pairFirst, 200, "/");
    }
    if (!(await updateTokens(c.env.DB, exchange.athleteId, current.version, encTokens, exchange.expiresAt)))
      console.info(`signin: athlete ${exchange.athleteId} tokens moved twice, kept theirs`);
  }
  await openSession(c, exchange.athleteId, now);
  console.info(`signin: athlete ${exchange.athleteId} signed in`);
  return c.redirect("/settings", 303);
}
