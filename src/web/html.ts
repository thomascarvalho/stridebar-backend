// The phone pages' HTML. Rendered on the server, no script, one small stylesheet.

import type { Lang, Texts } from "./i18n.ts";

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
}

/** A whole page around `body`, which must already be escaped HTML. */
export function page(lang: Lang, t: Texts, body: string, tabTitle: string = t.title): string {
  return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(tabTitle)}</title>
<link rel="icon" href="/favicon.png" type="image/png">
<link rel="apple-touch-icon" href="/static/icon-512.png">
<link rel="stylesheet" href="/static/app.css?v=${STYLESHEET_VERSION}">
</head>
<body>
<main>
<header><img src="/static/icon-512.png" width="48" height="48" alt=""><h1>${escapeHtml(t.title)}</h1></header>
${body}
</main>
<footer>
<picture>
<source srcset="/static/strava/powered-by-strava-white.png" media="(prefers-color-scheme: dark)">
<img src="/static/strava/powered-by-strava-black.png" width="146" height="15" alt="Powered by Strava">
</picture>
<a href="/privacy">${escapeHtml(t.privacy)}</a>
</footer>
</body>
</html>`;
}

export function codeForm(t: Texts, code: string, error: string | null, withIntro = true): string {
  const intro = withIntro ? t.intro.map((line) => `<p>${escapeHtml(line)}</p>`).join("\n") : "";
  const alert = error === null ? "" : `<p class="error" role="alert">${escapeHtml(error)}</p>`;
  return `${intro}
<form method="post" action="/connect">
<label for="code">${escapeHtml(t.codeLabel)}</label>
<input id="code" name="code" value="${escapeHtml(code)}" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="12" inputmode="text" required>
${alert}
<button type="submit">${escapeHtml(t.continue)}</button>
</form>`;
}

/** The page with the button to Strava: the official "Connect with Strava" artwork, unmodified. */
export function connectPage(t: Texts, url: string): string {
  return `<p class="ok">${escapeHtml(t.codeOk)}</p>
<p>${escapeHtml(t.connectIntro)}</p>
<a class="strava" href="${escapeHtml(url)}"><img src="/static/strava/connect-with-strava.png" width="237" height="48" alt="${escapeHtml(t.connectButton)}"></a>
<p class="note">${escapeHtml(t.connectNote)}</p>`;
}

/** A result page: a title, a line, and a way back to the code form when there is one. */
export function messagePage(t: Texts, title: string, line: string, again: string | null): string {
  const link = again === null ? "" : `\n<a class="again" href="${escapeHtml(again)}">${escapeHtml(t.startAgain)}</a>`;
  return `<h2>${escapeHtml(title)}</h2>
<p>${escapeHtml(line)}</p>${link}`;
}

export const STYLESHEET = `
:root { color-scheme: light dark; --accent: #2b6cb0; }
* { box-sizing: border-box; }
body { margin: 0; font: 17px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; background: Canvas; color: CanvasText; }
main { max-width: 26rem; margin: 0 auto; padding: 1.5rem 1rem 3rem; }
h1 { font-size: 1.6rem; margin: 0 0 1rem; }
label { display: block; font-weight: 600; margin: 1.25rem 0 .4rem; }
input { width: 100%; font: inherit; font-size: 1.6rem; letter-spacing: .3em; text-transform: uppercase; text-align: center; padding: .6rem; border: 2px solid GrayText; border-radius: .5rem; background: Field; color: FieldText; }
button { width: 100%; margin-top: 1rem; font: inherit; font-weight: 600; padding: .8rem; border: 0; border-radius: .5rem; background: var(--accent); color: #fff; }
.error { color: #c53030; font-weight: 600; }
.ok { font-size: 1.2rem; font-weight: 600; }
h2 { font-size: 1.3rem; margin: 1rem 0 .5rem; }
header { display: flex; align-items: center; gap: .75rem; margin-bottom: 1rem; }
header img { border-radius: .6rem; }
header h1 { margin: 0; }
a.strava { display: block; width: fit-content; margin: 1.25rem auto; }
a.strava img { display: block; }
a.again { display: block; text-align: center; margin-top: 1rem; font-weight: 600; padding: .8rem; border-radius: .5rem; text-decoration: none; border: 2px solid var(--accent); color: var(--accent); }
footer { max-width: 26rem; margin: 0 auto; padding: 0 1rem 2rem; display: flex; align-items: center; justify-content: space-between; gap: 1rem; font-size: .9rem; }
footer a { color: GrayText; }
.privacy h2 { font-size: 1.05rem; margin-top: 1.5rem; }
.tagline { font-size: 1.25rem; font-weight: 600; margin-top: 0; }
.pair { margin: 1.5rem 0; padding: 1rem; border: 2px solid var(--accent); border-radius: .75rem; }
.pair h2 { margin-top: 0; }
.steps li { margin: .5rem 0; }
.screens { width: 100%; height: auto; border-radius: .75rem; margin-top: .5rem; }
.film { display: block; width: 100%; height: auto; border-radius: .75rem; background: #000; }
main { max-width: 34rem; }
.privacy li { margin: .3rem 0; }
.note { font-size: .9rem; color: GrayText; }
`;

/**
 * A fingerprint of the stylesheet (FNV-1a, base 36), in its URL: a changed stylesheet gets a new
 * address, so each version can be cached for good and none outlives a deploy.
 */
export const STYLESHEET_VERSION = fnv1a(STYLESHEET);

function fnv1a(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

/** The privacy policy page's body. */
export function privacyPage(policy: {
  title: string;
  intro: string;
  sections: { title: string; lines: string[] }[];
  updated: string;
}): string {
  const sections = policy.sections
    .map(
      (section) =>
        `<h2>${escapeHtml(section.title)}</h2>\n<ul>${section.lines.map((line) => `<li>${escapeHtml(line)}</li>`).join("")}</ul>`,
    )
    .join("\n");
  return `<div class="privacy">
<h2>${escapeHtml(policy.title)}</h2>
<p>${escapeHtml(policy.intro)}</p>
${sections}
<p class="note">${escapeHtml(policy.updated)}</p>
</div>`;
}

/** The home page: what Stride Bar is, the code form, how it works and what the bar shows. */
export function homePage(t: Texts, code: string): string {
  const steps = t.how.map((line) => `<li>${escapeHtml(line)}</li>`).join("");
  return `<p class="tagline">${escapeHtml(t.tagline)}</p>
<p>${escapeHtml(t.pitch)}</p>
<video class="film" src="/static/stride-bar.mp4" poster="/static/stride-bar-poster.jpg" width="1920" height="1080" controls muted playsinline preload="none" aria-label="${escapeHtml(t.filmLabel)}"></video>
<section class="pair">
<h2>${escapeHtml(t.pairTitle)}</h2>
${codeForm(t, code, null, false)}
</section>
<h2>${escapeHtml(t.howTitle)}</h2>
<ol class="steps">${steps}</ol>
<h2>${escapeHtml(t.screensTitle)}</h2>
<img class="screens" src="/static/screens.svg" width="1200" height="1032" alt="${escapeHtml(t.screensAlt)}">
<p class="note"><a href="https://github.com/thomascarvalho/busy-stride-bar">${escapeHtml(t.sourceLine)}</a></p>`;
}
