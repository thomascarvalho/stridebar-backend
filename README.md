# Stride Bar backend

The server behind [Stride Bar](https://github.com/thomascarvalho/busy-stride-bar), a BUSY Bar app that shows your Strava runs and rides on the bar: the week, the last 12 weeks, the month, the year, your streak and your last activity with its personal records.

It runs at [stridebar.app](https://stridebar.app).

[![Stride Bar in 30 seconds: a BUSY Bar on a desk lights up with the week, then the screens one after the other, the pairing from a phone and a new run showing up. Click to play.](public/static/stride-bar-poster.jpg)](https://stridebar.app/static/stride-bar.mp4)

## Why a backend

The bar cannot sign in to Strava by itself: Strava's OAuth needs a client secret and a browser. So the bar pairs with this server the way a TV pairs with a code:

1. The bar shows a six-letter code.
2. On a phone, you open stridebar.app, type the code and connect Strava.
3. The bar says hello. From then on it asks this server for a summary of a few hundred bytes, never for raw Strava data.

There is no account to create.

Optionally, you can sign in with Strava on the site and paste your Runna calendar link: the bar then also shows your next workout, your plan's week and progress, and your race countdown. The link is stored encrypted, the calendar is read once an hour, and sooner after one of your Strava activities changes, and one click on Settings removes it. Stride Bar is not affiliated with Runna.

## What it keeps, and how

- **Strava tokens:** encrypted with AES-GCM, bound to the athlete's id. They are never logged.
- **Bars:** known by a hash of their device token, never by the token itself.
- **Summaries:** cached for 15 minutes. Strava's webhook drops them sooner when an activity changes.
- **Unlinking:** unlinking the last bar revokes Stride Bar's access on Strava and deletes everything about the athlete. A revocation on Strava's side deletes it too, once Strava confirms it.
- **The pages:** rendered on the server, with no script at all and a strict Content Security Policy. Pairing codes allow 20 attempts per IP and hour.

The full policy is at [stridebar.app/privacy](https://stridebar.app/privacy).

## Stack

[Cloudflare Workers](https://developers.cloudflare.com/workers/), [Hono](https://hono.dev), D1 (SQLite) and a Cron Trigger for the hourly cleanup. Tests run with Vitest in the Workers runtime.

`CLAUDE.md` describes the architecture, the pairing flow and the summary in detail.

## Run it

You need Node 24 and pnpm, and a Strava API application from [strava.com/settings/api](https://www.strava.com/settings/api). Set its callback domain to your Worker's.

```sh
pnpm install
cp .dev.vars.example .dev.vars   # then fill it in
pnpm db:migrate
pnpm dev                         # http://localhost:8787
pnpm check && pnpm lint && pnpm test
```

**Secrets.** In production, each of these is set with `pnpm wrangler secret put <NAME>`:

| Name | What it is |
| --- | --- |
| `STRAVA_CLIENT_ID`, `STRAVA_CLIENT_SECRET` | Your Strava application's credentials. |
| `TOKEN_ENC_KEY` | 32 random bytes, base64: `openssl rand -base64 32`. Never the key the tests use. |
| `STRAVA_WEBHOOK_VERIFY_TOKEN` | Any random string. Strava sends it back when it checks the webhook. |
| `STRAVA_WEBHOOK_SUBSCRIPTION_ID` | The id that `pnpm webhook create` prints. Optional. |

**Deploy.** Create the D1 database (`pnpm wrangler d1 create stridebar`), put its id in `wrangler.jsonc`, then run:

```sh
pnpm db:migrate:remote
pnpm run deploy
```

## The film

`video/` holds the 30-second film above as a HyperFrames project: HTML and GSAP rendered to MP4. Every screen in it is a capture from the app. See `video/README.md`.

## Licence

MIT. Strava's name and artwork belong to Strava and follow its [brand guidelines](https://developers.strava.com/guidelines/).
