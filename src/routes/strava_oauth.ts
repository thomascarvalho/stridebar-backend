// Where Strava sends the person back after its consent page: the code is traded for tokens, the
// tokens are encrypted and the bar is linked to the athlete.

import { Hono } from "hono";
import type { Env } from "../env.ts";
import { canReadActivities, exchangeCode } from "../strava/oauth.ts";
import { sealTokens } from "../store/crypto.ts";
import { linkAthlete, livePairCode, takeOAuthState } from "../store/db.ts";
import { messagePage, page } from "../web/html.ts";
import { langOf, TEXTS } from "../web/i18n.ts";

export const stravaOAuth = new Hono<{ Bindings: Env }>();

stravaOAuth.get("/strava/callback", async (c) => {
  const lang = langOf(c.req.header("Accept-Language"));
  const t = TEXTS[lang];
  const show = (title: string, line: string, status: 200 | 400 | 403 | 409 | 502 | 503, again: string | null = "/") =>
    c.html(page(lang, t, messagePage(t, title, line, again)), status);

  const now = Date.now();
  const state = c.req.query("state") ?? "";
  // Taken first, whatever comes next: a state never serves twice.
  const code = state === "" ? null : await takeOAuthState(c.env.DB, state, now);
  if (code === null) return show(t.badStateTitle, t.badState, 400);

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

  console.info(`oauth: athlete ${exchange.athleteId} linked`);
  return show(t.doneTitle, t.done, 200, null);
});
