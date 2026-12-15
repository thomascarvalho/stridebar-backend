import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

const BASE = "https://stridebar.test";
const call = (path: string, init: RequestInit = {}) => exports.default.fetch(new Request(`${BASE}${path}`, init));

async function liveCode(): Promise<string> {
  const res = await call("/pair", { method: "POST", headers: { "CF-Connecting-IP": "192.0.2.9" } });
  return ((await res.json()) as { pair_code: string }).pair_code;
}

const post = (code: string, lang = "en") =>
  call("/connect", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", "Accept-Language": lang },
    body: new URLSearchParams({ code }),
  });

describe("phone pages", () => {
  it("shows the code form, in English whatever the phone's language, prefilled from ?code=", async () => {
    const en = await call("/?code=k7f29q", { headers: { "Accept-Language": "en-GB,en;q=0.9" } });
    expect(en.status).toBe(200);
    const html = await en.text();
    expect(html).toContain("Code shown on your BUSY Bar");
    expect(html).toContain('value="K7F29Q"');

    const fr = await call("/", { headers: { "Accept-Language": "fr-FR,fr;q=0.9" } });
    expect(await fr.text()).toContain("Code shown on your BUSY Bar");
  });

  it("plays the film on the home page, from our own origin, without autoplay", async () => {
    const res = await call("/");
    const html = await res.text();
    expect(html).toContain('<div class="film"><video ');
    expect(html).toContain('src="/static/stride-bar.mp4"');
    expect(html).toContain('poster="/static/stride-bar-poster.jpg"');
    expect(html).not.toContain("autoplay");
    expect(res.headers.get("Content-Security-Policy")).toContain("media-src 'self'");
  });

  it("links the stylesheet by a fingerprint of its content, so a new one is never stuck in a cache", async () => {
    const html = await (await call("/")).text();
    const href = html.match(/href="(\/static\/app\.css\?v=[0-9a-z]+)"/)?.[1];
    expect(href).toBeDefined();

    const css = await call(href ?? "");
    expect(css.headers.get("Content-Type")).toContain("text/css");
    expect(css.headers.get("Cache-Control")).toBe("public, max-age=31536000, immutable");
    expect(await css.text()).toContain("color-scheme");

    // An old link, or none: served too, but checked again every time.
    expect((await call("/static/app.css")).headers.get("Cache-Control")).toBe("no-cache");
    expect((await call("/static/app.css?v=old")).headers.get("Cache-Control")).toBe("no-cache");
  });

  it("links every page to the home page, the settings, the privacy policy, busy.app and the source", async () => {
    const pages = [
      await (await call("/")).text(),
      await (await call("/privacy")).text(),
      await (await post("ZZZZZZ")).text(),
      await (await post(await liveCode())).text(),
    ];
    for (const html of pages) {
      expect(html).toContain('<a class="brand" href="/">');
      expect(html).toContain('href="/privacy"');
      // The way to sign in and add a Runna plan, from the header and the footer.
      expect(html.match(/href="\/settings"/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
      expect(html).toContain('href="https://busy.app"');
      expect(html).toContain('href="https://github.com/thomascarvalho/busy-stride-bar"');
      expect(html).toContain('href="https://github.com/thomascarvalho/stridebar-backend"');
    }
  });

  it("shows every screen of the bar, each with a text for screen readers", async () => {
    const html = await (await call("/")).text();
    for (const id of ["week", "weeks", "month", "year", "streak", "last-records"]) {
      expect(html).toMatch(new RegExp(`<img src="/static/screens/${id}\\.svg" width="720" height="160" alt="[^"]+">`));
    }
  });

  it("keeps the code form on a refused code, with what was typed", async () => {
    const html = await (await post("ab")).text();
    expect(html).toContain('<form class="pair" method="post" action="/connect">');
    expect(html).toContain('value="ab"');
    expect(html).toContain('role="alert"');
  });

  it("sends the security headers on every page", async () => {
    const res = await call("/");
    expect(res.headers.get("Content-Security-Policy")).toContain("default-src 'none'");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("Referrer-Policy")).toBe("no-referrer");
  });

  it("accepts a live code however it was typed", async () => {
    const code = await liveCode();
    const typed = `${code.slice(0, 3).toLowerCase()} ${code.slice(3)}`;
    const res = await post(typed);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("Code accepted.");
    expect(html).toContain("Connect with Strava");
  });

  it("refuses an unknown or malformed code, and escapes what was typed", async () => {
    const res = await post("<b>x</b>");
    expect(res.status).toBe(400);
    const html = await res.text();
    expect(html).toContain("not valid or has expired");
    expect(html).not.toContain("<b>x</b>");
    expect((await post("ZZZZZZ", "fr")).status).toBe(400);
  });
});

describe("privacy and branding", () => {
  it("serves an honest privacy policy, in English, with the contact", async () => {
    const en = await call("/privacy", { headers: { "Accept-Language": "en" } });
    expect(en.status).toBe(200);
    const html = await en.text();
    for (const text of [
      "What it reads",
      "activity:read_all",
      "AES-GCM",
      "15 minutes",
      "Revoke Access",
      "thomas@thomascarvalho.com",
      "Cloudflare",
    ])
      expect(html).toContain(text);
    expect(en.headers.get("Content-Security-Policy")).toContain("default-src 'none'");

    const fr = await (await call("/privacy", { headers: { "Accept-Language": "fr-FR" } })).text();
    expect(fr).toContain("What it reads");
  });

  it("tells what the optional Runna plan keeps, the cookies and every way to delete it", async () => {
    const html = await (await call("/privacy")).text();
    const from = html.indexOf("Runna calendar (optional)");
    const section = html.slice(from, html.indexOf("For how long", from));
    expect(section).toContain("deleted");
    expect(section).toContain("the link itself stays until you remove it");
    expect(section).toContain("time zone");
    expect(section).not.toContain("turns your calendar off");
    for (const text of ["encrypted", "Settings", "not affiliated with Runna"]) expect(section).toContain(text);
    const cookies = html.slice(html.indexOf("Cookies", from), html.indexOf("For how long", from));
    for (const text of ["__Host-sid", "__Host-oauth", "1 hour"]) expect(cookies).toContain(text);
    expect(html).toContain("15 December 2026");
  });

  it("says what happens to a sign-in without a bar, and to a revocation Strava could not take", async () => {
    const html = await (await call("/privacy")).text();
    const deleting = html.slice(html.indexOf("Deleting your data"));
    expect(deleting).toContain("without a paired bar keeps nothing");
    expect(deleting).toContain("refresh token, encrypted");
    expect(deleting).toContain("7 days at most");
  });

  it("shows the official Connect with Strava button, our icon first, and Powered by Strava with the privacy link on every page", async () => {
    const code = await liveCode();
    const html = await (await post(code)).text();
    expect(html).toContain(
      '<img src="/static/strava/connect-with-strava.png" width="237" height="48" alt="Connect with Strava">',
    );
    for (const page of [html, await (await call("/")).text(), await (await call("/privacy")).text()]) {
      expect(page).toContain('alt="Powered by Strava"');
      expect(page).toContain('href="/privacy"');
      expect(page).toContain('rel="icon" href="/favicon.png"');
      // Our own name and icon come before any Strava artwork.
      expect(page.indexOf("/static/icon-512.png")).toBeLessThan(page.indexOf("/static/strava/"));
    }
  });
});
