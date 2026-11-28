// The phone pages' HTML. Rendered on the server, no script, one small stylesheet.

import type { Lang, Texts } from "./i18n.ts";

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
}

/** A whole page around `body`, which must already be escaped HTML. */
export function page(lang: Lang, t: Texts, body: string): string {
  return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(t.title)}</title>
<link rel="stylesheet" href="/static/app.css">
</head>
<body>
<main>
<h1>${escapeHtml(t.title)}</h1>
${body}
</main>
</body>
</html>`;
}

export function codeForm(t: Texts, code: string, error: string | null): string {
  const intro = t.intro.map((line) => `<p>${escapeHtml(line)}</p>`).join("\n");
  const alert = error === null ? "" : `<p class="error" role="alert">${escapeHtml(error)}</p>`;
  return `${intro}
<form method="post" action="/connect">
<label for="code">${escapeHtml(t.codeLabel)}</label>
<input id="code" name="code" value="${escapeHtml(code)}" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="12" inputmode="text" required>
${alert}
<button type="submit">${escapeHtml(t.continue)}</button>
</form>`;
}

/** The page with the button to Strava. Step 4 puts the official "Connect with Strava" artwork in it. */
export function connectPage(t: Texts, url: string): string {
  return `<p class="ok">${escapeHtml(t.codeOk)}</p>
<p>${escapeHtml(t.connectIntro)}</p>
<a class="strava" href="${escapeHtml(url)}">${escapeHtml(t.connectButton)}</a>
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
a.strava, a.again { display: block; text-align: center; margin-top: 1rem; font-weight: 600; padding: .8rem; border-radius: .5rem; text-decoration: none; }
a.strava { background: #fc5200; color: #fff; }
a.again { border: 2px solid var(--accent); color: var(--accent); }
.note { font-size: .9rem; color: GrayText; }
`;
