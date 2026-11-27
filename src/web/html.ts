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
`;
