// The pages a person opens on their phone: the code form, then the button to Strava.

import { type Context, Hono } from "hono";
import type { Env } from "../env.ts";
import { cachedFeed, fetchFeed, PLAN_TTL_MS, RUNNA_URL } from "../runna/feed.ts";
import { type PlanWorkout, parseRunnaFeed, planView } from "../runna/plan.ts";
import { authorizeUrl, isMobile } from "../strava/oauth.ts";
import { normalizePairCode, oauthState, openSecret, sealSecret } from "../store/crypto.ts";
import {
  createOAuthState,
  getAthlete,
  getPlanCache,
  getRunnaUrl,
  hit,
  livePairCode,
  removeRunna,
  saveRunna,
} from "../store/db.ts";
import {
  codePage,
  connectPage,
  homePage,
  messagePage,
  page,
  privacyPage,
  settingsPage,
  signInPage,
  STYLESHEET,
  STYLESHEET_VERSION,
} from "../web/html.ts";
import { LANG, TEXTS } from "../web/i18n.ts";
import { PRIVACY } from "../web/privacy.ts";
import { bindOAuthState, closeSession, sameOrigin, sessionOf } from "../web/session.ts";

/** No script at all, styles, images and the film from our own origin only, nothing framed, forms posted back here only. */
const CSP =
  "default-src 'none'; style-src 'self'; img-src 'self'; media-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";

/** Codes typed per IP and hour: plenty for a person, far too few to guess a code among 887 million. */
export const CONNECT_LIMIT_PER_HOUR = 20;
const HOUR_MS = 3_600_000;

export const web = new Hono<{ Bindings: Env }>();

web.use("*", async (c, next) => {
  await next();
  if (c.res.headers.get("Content-Type")?.startsWith("text/html")) {
    c.res.headers.set("Content-Security-Policy", CSP);
    c.res.headers.set("X-Content-Type-Options", "nosniff");
    c.res.headers.set("Referrer-Policy", "no-referrer");
    c.res.headers.set("Cache-Control", "no-store");
  }
});

/**
 * The settings and the sign-in live on BASE_URL's origin only: their cookies are `__Host-`, bound to
 * the host that set them, so a sign-in started on another address (the Worker's workers.dev one)
 * could never finish. Those two pages send the browser there first. The bar's API is left alone.
 */
for (const path of ["/settings", "/signin"]) {
  web.get(path, async (c, next) => {
    const base = new URL(c.env.BASE_URL).origin;
    const url = new URL(c.req.url);
    if (url.origin !== base) return c.redirect(`${base}${url.pathname}${url.search}`, 302);
    await next();
  });
}

web.get("/", (c) => {
  const lang = LANG;
  const t = TEXTS[lang];
  const code = normalizePairCode(c.req.query("code") ?? "") ?? "";
  return c.html(page(lang, t, homePage(t, code)));
});

web.post("/connect", async (c) => {
  const lang = LANG;
  const t = TEXTS[lang];
  const now = Date.now();
  const clientId = c.env.STRAVA_CLIENT_ID;
  if (clientId === undefined || clientId === "")
    return c.html(page(lang, t, messagePage(t, t.title, t.notConfigured, null)), 503);

  const ip = c.req.header("CF-Connecting-IP") ?? "unknown";
  const hour = Math.floor(now / HOUR_MS);
  if ((await hit(c.env.DB, `connect:${ip}:${hour}`, (hour + 1) * HOUR_MS)) > CONNECT_LIMIT_PER_HOUR) {
    return c.html(page(lang, t, messagePage(t, t.title, t.tooMany, null)), 429);
  }

  const form = await c.req.parseBody();
  const typed = typeof form.code === "string" ? form.code : "";
  const code = normalizePairCode(typed);
  const live = code === null ? null : await livePairCode(c.env.DB, code, now);
  if (code === null || live === null) return c.html(page(lang, t, codePage(t, typed.slice(0, 12), t.badCode)), 400);

  // Single use, and no longer valid than the code it started from.
  const state = oauthState();
  await createOAuthState(c.env.DB, state, code, Math.min(live.expiresAt, now + 10 * 60_000));
  bindOAuthState(c, state);
  return c.html(
    page(lang, t, connectPage(t, authorizeUrl(c.env, clientId, state, isMobile(c.req.header("User-Agent"))))),
  );
});

/** A post that did not come from our own pages: a page that leads back to the settings. */
function refused(c: Context<{ Bindings: Env }>) {
  const t = TEXTS[LANG];
  return c.html(page(LANG, t, messagePage(t, t.refusedTitle, t.refused, "/settings", t.settings)), 403);
}

/** Sign-ins per IP and hour, like the codes typed. */
export const SIGNIN_LIMIT_PER_HOUR = 20;

web.get("/signin", async (c) => {
  const lang = LANG;
  const t = TEXTS[lang];
  const now = Date.now();
  const clientId = c.env.STRAVA_CLIENT_ID;
  if (clientId === undefined || clientId === "")
    return c.html(page(lang, t, messagePage(t, t.title, t.notConfigured, null)), 503);

  const ip = c.req.header("CF-Connecting-IP") ?? "unknown";
  const hour = Math.floor(now / HOUR_MS);
  if ((await hit(c.env.DB, `signin:${ip}:${hour}`, (hour + 1) * HOUR_MS)) > SIGNIN_LIMIT_PER_HOUR) {
    return c.html(page(lang, t, messagePage(t, t.title, t.tooMany, null)), 429);
  }

  const state = oauthState();
  await createOAuthState(c.env.DB, state, "", now + 10 * 60_000, "signin");
  bindOAuthState(c, state);
  return c.redirect(authorizeUrl(c.env, clientId, state, isMobile(c.req.header("User-Agent"))), 302);
});

/** A form on our pages only: a cross-site post is refused, so nobody is signed out behind their back. */
web.post("/signout", async (c) => {
  if (!sameOrigin(c)) return refused(c);
  await closeSession(c);
  return c.redirect("/", 303);
});

/** The signed-in athlete, or null: no session, an expired one, or one whose athlete was forgotten since. */
async function signedIn(c: Context<{ Bindings: Env }>, now: number): Promise<{ id: number; firstname: string } | null> {
  const id = await sessionOf(c, now);
  if (id === null) return null;
  const athlete = await getAthlete(c.env.DB, id);
  return athlete === null ? null : { id, firstname: athlete.firstname ?? "" };
}

/** What the page shows of a saved Runna calendar: never the URL, only its last characters, and the next workout. */
async function runnaView(
  env: Env,
  athleteId: number,
  now: number,
): Promise<{ hint: string; next: PlanWorkout | null; gone: boolean } | null> {
  const sealed = await getRunnaUrl(env.DB, athleteId);
  if (sealed === null) return null;
  let hint = "…";
  if (env.TOKEN_ENC_KEY !== undefined) {
    try {
      hint = `…${(await openSecret(sealed, athleteId, env.TOKEN_ENC_KEY)).slice(-6)}`;
    } catch {
      console.error(`settings: athlete ${athleteId}, Runna URL cannot be opened`);
    }
  }
  let next: PlanWorkout | null = null;
  const cache = await getPlanCache(env.DB, athleteId);
  const feed = cache === null ? null : cachedFeed(cache.json);
  if (feed !== null && typeof feed !== "string") {
    try {
      next = planView(feed, now).next;
    } catch {
      next = null;
    }
  }
  return { hint, next, gone: feed === "gone" };
}

web.get("/settings", async (c) => {
  const lang = LANG;
  const t = TEXTS[lang];
  const now = Date.now();
  const athlete = await signedIn(c, now);
  if (athlete === null) return c.html(page(lang, t, signInPage(t)));
  const runna = await runnaView(c.env, athlete.id, now);
  return c.html(page(lang, t, settingsPage(t, { firstname: athlete.firstname, runna, error: null })));
});

/** Runna saves per athlete and hour: each one fetches the feed. */
export const RUNNA_SAVE_LIMIT_PER_HOUR = 10;

/** Saves the athlete's Runna calendar, once its feed was read and holds a plan. The URL is never logged. */
web.post("/settings/runna", async (c) => {
  if (!sameOrigin(c)) return refused(c);
  const lang = LANG;
  const t = TEXTS[lang];
  const now = Date.now();
  const athlete = await signedIn(c, now);
  if (athlete === null) return c.redirect("/settings", 303);
  const key = c.env.TOKEN_ENC_KEY;
  if (key === undefined || key === "")
    return c.html(page(lang, t, messagePage(t, t.title, t.notConfigured, null)), 503);

  // The page never echoes what was typed: an invalid value is not worth showing, a valid one is a secret.
  const refuse = (error: string) =>
    c.html(page(lang, t, settingsPage(t, { firstname: athlete.firstname, runna: null, error })), 400);
  // Each save reads Runna's feed: a few an hour are plenty for a person.
  const hour = Math.floor(now / HOUR_MS);
  if ((await hit(c.env.DB, `runna:${athlete.id}:${hour}`, (hour + 1) * HOUR_MS)) > RUNNA_SAVE_LIMIT_PER_HOUR) {
    console.info(`settings: athlete ${athlete.id}, too many Runna saves`);
    return c.html(
      page(lang, t, settingsPage(t, { firstname: athlete.firstname, runna: null, error: t.runnaTooMany })),
      429,
    );
  }

  const form = await c.req.parseBody();
  const url = typeof form.url === "string" ? form.url.trim() : "";
  if (!RUNNA_URL.test(url)) return refuse(t.runnaBadUrl);

  const res = await fetchFeed(url, null);
  if (res.type !== "ok") {
    console.info(
      `settings: athlete ${athlete.id}, Runna feed refused (${res.type}, HTTP ${"status" in res ? res.status : 304})`,
    );
    return refuse(res.type === "gone" ? t.runnaGone : t.runnaFailed);
  }
  const feed = parseRunnaFeed(res.text);
  if (feed === null) {
    console.info(`settings: athlete ${athlete.id}, Runna feed without a plan`);
    return refuse(t.runnaNoPlan);
  }
  const sealed = await sealSecret(url, athlete.id, key);
  await saveRunna(c.env.DB, athlete.id, sealed, JSON.stringify(feed), res.etag, now + PLAN_TTL_MS);
  console.info(`settings: athlete ${athlete.id}, Runna calendar saved`);
  return c.redirect("/settings", 303);
});

/** Forgets the athlete's Runna calendar and its plan; the next summary has no plan. */
web.post("/settings/runna/delete", async (c) => {
  if (!sameOrigin(c)) return refused(c);
  const athlete = await signedIn(c, Date.now());
  if (athlete === null) return c.redirect("/settings", 303);
  await removeRunna(c.env.DB, athlete.id);
  console.info(`settings: athlete ${athlete.id}, Runna calendar removed`);
  return c.redirect("/settings", 303);
});

web.get("/privacy", (c) => {
  const lang = LANG;
  const policy = PRIVACY[lang];
  return c.html(page(lang, TEXTS[lang], privacyPage(policy), `Stride Bar: ${policy.title}`));
});

web.get("/static/app.css", (c) => {
  c.header("Content-Type", "text/css; charset=utf-8");
  // The pages link it by its fingerprint: that address never changes content. Any other is checked each time.
  const current = c.req.query("v") === STYLESHEET_VERSION;
  c.header("Cache-Control", current ? "public, max-age=31536000, immutable" : "no-cache");
  c.header("X-Content-Type-Options", "nosniff");
  return c.body(STYLESHEET);
});
