// The phone pages' HTML. Rendered on the server, no script, one small stylesheet.

import type { PlanWorkout } from "../runna/plan.ts";
import type { Lang, Texts } from "./i18n.ts";

export const BUSY_URL = "https://busy.app";
export const APP_REPO = "https://github.com/thomascarvalho/busy-stride-bar";
export const SERVER_REPO = "https://github.com/thomascarvalho/stridebar-backend";

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
}

/**
 * A whole page around `body`, which must already be escaped HTML. Every page has the same header
 * (home, the BUSY Bar, the source) and footer (Powered by Strava, privacy, the source, busy.app).
 */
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
<div class="wrap">
<header class="top">
<a class="brand" href="/"><img src="/static/icon-512.png" width="36" height="36" alt="">${escapeHtml(t.title)}</a>
<nav><a href="/settings">${escapeHtml(t.settings)}</a><a class="more" href="${BUSY_URL}">${escapeHtml(t.navBusy)}</a><a class="more" href="${APP_REPO}">${escapeHtml(t.navSource)}</a></nav>
</header>
<main>
${body}
</main>
<footer class="foot">
<picture>
<source srcset="/static/strava/powered-by-strava-white.png" media="(prefers-color-scheme: dark)">
<img src="/static/strava/powered-by-strava-black.png" width="146" height="15" alt="Powered by Strava">
</picture>
<nav><a href="/settings">${escapeHtml(t.settings)}</a><a href="/privacy">${escapeHtml(t.privacy)}</a><a href="${APP_REPO}">${escapeHtml(t.footApp)}</a><a href="${SERVER_REPO}">${escapeHtml(t.footServer)}</a><a href="${BUSY_URL}">${escapeHtml(t.footBusy)}</a></nav>
</footer>
</div>
</body>
</html>`;
}

/** The code form, in its card: on the home page, and again when a code was refused. */
export function codeForm(t: Texts, code: string, error: string | null): string {
  const alert = error === null ? "" : `\n<p class="error" role="alert">${escapeHtml(error)}</p>`;
  return `<form class="pair" method="post" action="/connect">
<h2>${escapeHtml(t.pairTitle)}</h2>
<p>${escapeHtml(t.pairIntro)}</p>
<label for="code">${escapeHtml(t.codeLabel)}</label>
<input id="code" name="code" value="${escapeHtml(code)}" placeholder="K7F29Q" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="12" inputmode="text" required>${alert}
<button type="submit">${escapeHtml(t.continue)}</button>
<p class="fine">${escapeHtml(t.pairFine)}</p>
</form>`;
}

/** A page of its own around the code form, after a refused code. */
export function codePage(t: Texts, code: string, error: string | null): string {
  return `<div class="narrow">
${codeForm(t, code, error)}
</div>`;
}

/** The page with the button to Strava: the official "Connect with Strava" artwork, unmodified. */
export function connectPage(t: Texts, url: string): string {
  return `<div class="narrow card">
<p class="ok">${escapeHtml(t.codeOk)}</p>
<p>${escapeHtml(t.connectIntro)}</p>
<a class="strava" href="${escapeHtml(url)}"><img src="/static/strava/connect-with-strava.png" width="237" height="48" alt="${escapeHtml(t.connectButton)}"></a>
<p class="note">${escapeHtml(t.connectNote)}</p>
</div>`;
}

/** A result page: a title, a line, and a way back to the code form when there is one. */
export function messagePage(
  t: Texts,
  title: string,
  line: string,
  again: string | null,
  label: string = t.startAgain,
): string {
  const link = again === null ? "" : `\n<a class="again" href="${escapeHtml(again)}">${escapeHtml(label)}</a>`;
  return `<div class="narrow card">
<h2>${escapeHtml(title)}</h2>
<p>${escapeHtml(line)}</p>${link}
</div>`;
}

/** The pairing's success page: the result, and the way to the settings. */
export function donePage(t: Texts): string {
  return `<div class="narrow card">
<h2>${escapeHtml(t.doneTitle)}</h2>
<p>${escapeHtml(t.done)}</p>
<p>${escapeHtml(t.doneRunna)}</p>
<a class="again" href="/settings">${escapeHtml(t.settings)}</a>
</div>`;
}

/** The settings' sign-in page: the official "Connect with Strava" artwork, unmodified, to /signin. */
export function signInPage(t: Texts): string {
  return `<div class="narrow card">
<h2>${escapeHtml(t.signInTitle)}</h2>
<p>${escapeHtml(t.signInIntro)}</p>
<p class="note">${escapeHtml(t.signInNeedsBar)}</p>
<a class="strava" href="/signin"><img src="/static/strava/connect-with-strava.png" width="237" height="48" alt="${escapeHtml(t.connectButton)}"></a>
</div>`;
}

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** A plan's workout in a line: "Thu 17 Dec: EASY_RUN, 7 km", or its duration when it has no distance. */
export function workoutLine(w: PlanWorkout): string {
  const day = new Date(`${w.date}T00:00:00Z`);
  const date = `${DAYS[day.getUTCDay()]} ${day.getUTCDate()} ${MONTHS[day.getUTCMonth()]}`;
  const amount = w.km !== null ? `${w.km} km` : w.duration_s !== null ? `${Math.round(w.duration_s / 60)} min` : null;
  return amount === null ? `${date}: ${w.type}` : `${date}: ${w.type}, ${amount}`;
}

/**
 * The settings page: the Runna calendar, saved (its last characters only, the next workout, a way
 * to remove it) or not (the how-to and the form), and the way to sign out.
 */
export function settingsPage(
  t: Texts,
  view: {
    firstname: string;
    runna: { hint: string; next: PlanWorkout | null; gone: boolean } | null;
    error: string | null;
  },
): string {
  const alert = view.error === null ? "" : `\n<p class="error" role="alert">${escapeHtml(view.error)}</p>`;
  const runna =
    view.runna === null
      ? `<ol class="howto">
${t.runnaHow.map((step) => `<li>${escapeHtml(step)}</li>`).join("\n")}
</ol>
<form method="post" action="/settings/runna">
<label for="url">${escapeHtml(t.runnaLabel)}</label>
<input id="url" type="url" name="url" placeholder="https://cal.runna.com/…" autocomplete="off" autocapitalize="none" spellcheck="false" maxlength="200" required>${alert}
<button type="submit">${escapeHtml(t.runnaSave)}</button>
</form>`
      : `<p>${escapeHtml(t.runnaSaved)} <code>${escapeHtml(view.runna.hint)}</code></p>
${
  view.runna.gone
    ? `<p class="error" role="alert">${escapeHtml(t.runnaNoLongerShared)}</p>`
    : `<p>${escapeHtml(t.runnaNext)} <b>${escapeHtml(view.runna.next === null ? t.runnaNoNext : workoutLine(view.runna.next))}</b></p>`
}${alert}
<form method="post" action="/settings/runna/delete">
<button type="submit" class="quiet">${escapeHtml(t.runnaDelete)}</button>
</form>`;
  return `<div class="narrow settings">
<p class="hello">${escapeHtml(view.firstname === "" ? t.hello : `${t.hello}, ${view.firstname}`)}</p>
<section class="card">
<h2>${escapeHtml(t.runnaTitle)}</h2>
<p>${escapeHtml(t.runnaIntro)}</p>
${runna}
<p class="note">${escapeHtml(t.runnaFine)}</p>
</section>
<form class="signout" method="post" action="/signout">
<button type="submit">${escapeHtml(t.signOut)}</button>
</form>
</div>`;
}

export const STYLESHEET = `
:root {
  color-scheme: light dark;
  --ground: #ececee; --card: #ffffff; --ink: #121316; --quiet: #5d616a; --line: #d9dade; --bezel: #070707;
  --week: #e37f00; --trend: #7a4cf0; --month: #0090cf; --year: #a87a00; --streak: #0b8f3a; --last: #e0336a;
  --led: #ff9f1a; --error: #c53030;
}
@media (prefers-color-scheme: dark) {
  :root {
    --ground: #0d0e10; --card: #17181b; --ink: #f2f2f4; --quiet: #9a9ea8; --line: #2a2c31;
    --week: #ff9f1a; --trend: #9b7bff; --month: #2ab4f0; --year: #e0b02a; --streak: #2fcf62; --last: #ff5a8a;
    --error: #ff6b6b;
  }
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--ground); color: var(--ink); font: 17px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; -webkit-font-smoothing: antialiased; }
a { color: inherit; }
.wrap { max-width: 72rem; margin: 0 auto; padding: 0 1.25rem; }

.top { display: flex; align-items: center; justify-content: space-between; gap: 1rem; padding: 1.25rem 0; }
.brand { display: flex; align-items: center; gap: .7rem; font-weight: 850; font-size: 1.3rem; letter-spacing: -.02em; text-decoration: none; }
.brand img { border-radius: .55rem; }
.top nav { display: flex; gap: 1.25rem; }
.top nav a { color: var(--quiet); font-weight: 600; font-size: .95rem; text-decoration: none; }
.top nav a:hover, .brand:hover { color: var(--ink); }
/* On a phone the header keeps Settings only: BUSY Bar and the source are in the footer too. */
@media (max-width: 34rem) { .top nav a.more { display: none; } }

.hero { display: flex; flex-direction: column; gap: 2rem; padding: 1.5rem 0 3rem; }
.hero h1 { font-size: 2.3rem; line-height: 1.02; letter-spacing: -.045em; font-weight: 900; margin: 0 0 .6rem; }
.hero h1 em { font-style: normal; color: var(--week); }
.lede { font-size: 1.05rem; color: var(--quiet); margin: 0; max-width: 34rem; }
.lede a { color: var(--ink); font-weight: 600; }
.chips { display: none; flex-wrap: wrap; gap: .5rem; padding: 0; margin: 1.5rem 0 0; list-style: none; }
.chips li { font-weight: 700; font-size: .9rem; padding: .3rem .75rem; border-radius: 99rem; background: var(--card); border: 1px solid var(--line); }
.chips li::before { content: ""; display: inline-block; width: .6rem; height: .6rem; border-radius: 50%; margin-right: .45rem; background: currentColor; }
@media (min-width: 60rem) {
  .hero { display: grid; grid-template-columns: 1.15fr .85fr; gap: 4rem; align-items: center; padding: 3.5rem 0 4.5rem; }
  .hero h1 { font-size: 4.6rem; margin-bottom: 1.1rem; }
  .lede { font-size: 1.2rem; }
  .chips { display: flex; }
}
.c-week { color: var(--week); } .c-weeks { color: var(--trend); } .c-month { color: var(--month); }
.c-year { color: var(--year); } .c-streak { color: var(--streak); } .c-last-records { color: var(--last); }

.pair, .card { background: var(--card); border: 1px solid var(--line); border-radius: 1.5rem; padding: 1.6rem; box-shadow: 0 30px 60px -35px rgba(0,0,0,.35); }
.pair h2 { margin: 0 0 .2rem; font-size: 1.35rem; letter-spacing: -.02em; }
.pair p { margin: 0 0 1.1rem; color: var(--quiet); font-size: .95rem; }
.pair label { display: block; font-weight: 700; font-size: .85rem; text-transform: uppercase; letter-spacing: .08em; color: var(--quiet); margin-bottom: .5rem; }
.pair input {
  width: 100%; font: 700 2.1rem/1 ui-monospace, "SF Mono", Menlo, monospace; letter-spacing: .45em; text-indent: .45em;
  text-transform: uppercase; text-align: center; padding: 1rem .5rem; border-radius: 1rem; border: 0;
  background: var(--bezel); color: var(--led); caret-color: var(--led);
  box-shadow: inset 0 0 0 1px #222, 0 0 0 4px var(--card), 0 0 0 5px var(--line);
}
.pair input::placeholder { color: #3a2a12; }
.pair input:focus { outline: none; box-shadow: inset 0 0 0 1px #333, 0 0 0 4px var(--card), 0 0 0 6px var(--week); }
.pair button { width: 100%; margin-top: 1rem; font: inherit; font-weight: 800; font-size: 1.1rem; padding: .95rem; border: 0; border-radius: 99rem; background: var(--ink); color: var(--ground); cursor: pointer; }
.pair .fine { margin: .9rem 0 0; font-size: .85rem; text-align: center; }
.pair .error { margin: .8rem 0 0; color: var(--error); font-weight: 600; font-size: .95rem; }

.film { margin: 0 0 4.5rem; }
.film video { display: block; width: 100%; height: auto; border-radius: 1.5rem; background: #000; box-shadow: 0 0 0 8px var(--card), 0 0 0 9px var(--line), 0 40px 80px -40px rgba(0,0,0,.45); }

.title { font-size: 1.9rem; letter-spacing: -.035em; font-weight: 900; line-height: 1.1; margin: 0 0 .5rem; }
.sub { color: var(--quiet); margin: 0 0 2rem; font-size: 1.1rem; }
@media (min-width: 48rem) { .title { font-size: 2.6rem; } }
.how, .screens { padding-bottom: 4.5rem; }
.steps { display: grid; gap: 1rem; padding: 0; margin: 0; list-style: none; counter-reset: step; }
.steps li { background: var(--card); border: 1px solid var(--line); border-radius: 1.25rem; padding: 1.4rem; counter-increment: step; }
.steps li::before { content: counter(step); display: block; font: 900 2.6rem/1 system-ui, sans-serif; letter-spacing: -.04em; margin-bottom: .6rem; }
.steps li:nth-child(1)::before { color: var(--week); }
.steps li:nth-child(2)::before { color: var(--trend); }
.steps li:nth-child(3)::before { color: var(--streak); }
.steps strong { display: block; font-size: 1.1rem; margin-bottom: .25rem; }
.steps span { color: var(--quiet); }
.grid { display: grid; gap: 1.25rem; }
@media (min-width: 48rem) { .steps { grid-template-columns: repeat(3, 1fr); } .grid { grid-template-columns: repeat(2, 1fr); } }
.screen { margin: 0; }
.led { position: relative; aspect-ratio: 720 / 160; background: var(--bezel); border-radius: 1rem; box-shadow: 0 0 0 6px var(--card), 0 0 0 7px var(--line); }
.led img { position: absolute; inset: 3.2%; width: 93.6%; height: auto; }
.screen figcaption { padding: 1rem .25rem 0; }
.screen b { font-size: 1.05rem; }
.screen figcaption span { display: block; color: var(--quiet); font-size: .95rem; }

.narrow { max-width: 30rem; margin: 1.5rem auto 4rem; }
.card h2 { margin: 0 0 .5rem; font-size: 1.35rem; letter-spacing: -.02em; }
.card p { margin: 0 0 1rem; }
.ok { font-size: 1.2rem; font-weight: 700; color: var(--streak); }
.note { font-size: .9rem; color: var(--quiet); }
a.strava { display: block; width: fit-content; margin: 1.5rem auto; }
a.strava img { display: block; }
a.again { display: block; text-align: center; margin-top: 1.25rem; font-weight: 800; padding: .85rem; border-radius: 99rem; text-decoration: none; background: var(--ink); color: var(--ground); }

.settings .hello { font-size: 1.35rem; font-weight: 800; letter-spacing: -.02em; margin: 0 0 1rem; }
.settings .card { margin-bottom: 1.25rem; }
.howto { padding-left: 1.2rem; margin: 0 0 1.25rem; }
.howto li { margin: .35rem 0; }
.settings label { display: block; font-weight: 700; font-size: .85rem; text-transform: uppercase; letter-spacing: .08em; color: var(--quiet); margin-bottom: .5rem; }
.settings input { width: 100%; font: 1rem/1.3 ui-monospace, "SF Mono", Menlo, monospace; padding: .8rem; border-radius: .8rem; border: 1px solid var(--line); background: var(--ground); color: var(--ink); }
.settings input:focus { outline: 2px solid var(--week); outline-offset: 1px; }
.settings button { width: 100%; margin-top: 1rem; font: inherit; font-weight: 800; padding: .85rem; border: 0; border-radius: 99rem; background: var(--ink); color: var(--ground); cursor: pointer; }
.settings button.quiet, .signout button { background: transparent; color: var(--ink); border: 1px solid var(--line); }
.settings .error { margin: .8rem 0 0; color: var(--error); font-weight: 600; font-size: .95rem; }
.settings .note { margin: 1rem 0 0; }
.settings code { font-family: ui-monospace, "SF Mono", Menlo, monospace; }

.prose { max-width: 40rem; margin: 1rem auto 4rem; }
.prose h1 { font-size: 2.3rem; letter-spacing: -.04em; font-weight: 900; margin: 0 0 .75rem; }
.prose h2 { font-size: 1.15rem; margin: 2rem 0 .5rem; }
.prose ul { padding-left: 1.2rem; }
.prose li { margin: .35rem 0; }

.foot { border-top: 1px solid var(--line); padding: 1.5rem 0 2.5rem; display: flex; flex-wrap: wrap; gap: 1rem 2rem; align-items: center; justify-content: space-between; font-size: .9rem; color: var(--quiet); }
.foot nav { display: flex; flex-wrap: wrap; gap: .5rem 1.25rem; }
.foot a { color: var(--quiet); }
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
  return `<div class="prose privacy">
<h1>${escapeHtml(policy.title)}</h1>
<p>${escapeHtml(policy.intro)}</p>
${sections}
<p class="note">${escapeHtml(policy.updated)}</p>
</div>`;
}

/** The home page: the promise and the code form, the film, how it works and every screen. */
export function homePage(t: Texts, code: string): string {
  const [lead, link, rest] = t.lede;
  const chips = t.screens.map((s) => `<li class="c-${s.id}">${escapeHtml(s.name)}</li>`).join("");
  const steps = t.how
    .map((step) => `<li><strong>${escapeHtml(step.title)}</strong><span>${escapeHtml(step.text)}</span></li>`)
    .join("\n");
  const screens = t.screens
    .map(
      (s) => `<figure class="screen">
<div class="led"><img src="/static/screens/off.svg" width="720" height="160" alt=""><img src="/static/screens/${s.id}.svg" width="720" height="160" alt="${escapeHtml(s.alt)}"></div>
<figcaption><b class="c-${s.id}">${escapeHtml(s.name)}</b><span>${escapeHtml(s.caption)}</span></figcaption>
</figure>`,
    )
    .join("\n");
  return `<div class="hero">
<div>
<h1>${escapeHtml(t.headline[0])} <em>${escapeHtml(t.headline[1])}</em></h1>
<p class="lede">${escapeHtml(lead)}<a href="${BUSY_URL}">${escapeHtml(link)}</a>${escapeHtml(rest)}</p>
<ul class="chips">${chips}</ul>
</div>
${codeForm(t, code, null)}
</div>
<div class="film"><video src="/static/stride-bar.mp4" poster="/static/stride-bar-poster.jpg" width="1920" height="1080" controls muted playsinline preload="none" aria-label="${escapeHtml(t.filmLabel)}"></video></div>
<section class="how">
<h2 class="title">${escapeHtml(t.howTitle)}</h2>
<p class="sub">${escapeHtml(t.howSub)}</p>
<ol class="steps">
${steps}
</ol>
</section>
<section class="screens">
<h2 class="title">${escapeHtml(t.screensTitle)}</h2>
<p class="sub">${escapeHtml(t.screensSub)}</p>
<div class="grid">
${screens}
</div>
</section>`;
}
