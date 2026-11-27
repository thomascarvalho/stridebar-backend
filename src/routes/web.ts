// The pages a person opens on their phone: the code form, then (step 2) the Strava connection.

import { Hono } from "hono";
import type { Env } from "../env.ts";
import { normalizePairCode } from "../store/crypto.ts";
import { findPairCode } from "../store/db.ts";
import { codeForm, escapeHtml, page, STYLESHEET } from "../web/html.ts";
import { langOf, TEXTS } from "../web/i18n.ts";

/** No script at all, styles from our own origin only, nothing framed, forms posted back here only. */
const CSP =
  "default-src 'none'; style-src 'self'; img-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";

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

web.get("/", (c) => {
  const lang = langOf(c.req.header("Accept-Language"));
  const t = TEXTS[lang];
  const code = normalizePairCode(c.req.query("code") ?? "") ?? "";
  return c.html(page(lang, t, codeForm(t, code, null)));
});

web.post("/connect", async (c) => {
  const lang = langOf(c.req.header("Accept-Language"));
  const t = TEXTS[lang];
  const form = await c.req.parseBody();
  const typed = typeof form.code === "string" ? form.code : "";
  const code = normalizePairCode(typed);
  const device = code === null ? null : await findPairCode(c.env.DB, code, Date.now());

  if (device === null) return c.html(page(lang, t, codeForm(t, typed.slice(0, 12), t.badCode)), 400);

  // Step 2 creates the OAuth state here and shows the "Connect with Strava" button.
  return c.html(page(lang, t, `<p class="ok">${escapeHtml(t.codeOk)}</p><p>${escapeHtml(t.stravaSoon)}</p>`));
});

web.get("/static/app.css", (c) => {
  c.header("Content-Type", "text/css; charset=utf-8");
  c.header("Cache-Control", "public, max-age=86400");
  c.header("X-Content-Type-Options", "nosniff");
  return c.body(STYLESHEET);
});
