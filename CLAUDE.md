# Stride Bar backend

The backend of Stride Bar, a BUSY Bar app that shows a runner's or a rider's Strava stats. It pairs a bar with a Strava account the way a TV pairs with a code, holds the Strava OAuth client secret and the athletes' tokens, and serves each bar a JSON summary of a few hundred bytes. It is the only place those secrets exist, and only as Worker secrets: none is in this repository, which is public (MIT, like the app). Keep it that way: secrets go in `wrangler secret put`, `.dev.vars` or `.env.webhook`, all git-ignored, and tests use made-up values.

Runs on Cloudflare Workers, at https://stridebar.app (a domain on Cloudflare, the Worker its custom domain), and still at https://stridebar.carvalho-thomas.workers.dev for bars on releases before 0.2.2, with D1 for storage and a Cron Trigger for cleanup.

## Commands

```sh
pnpm install
pnpm dev            # wrangler dev, local Worker and local D1 on http://localhost:8787
pnpm test           # vitest
pnpm check          # tsc --noEmit
pnpm lint           # biome lint
pnpm fmt            # biome format --write
pnpm db:migrate     # apply migrations to the local D1
pnpm db:migrate:remote  # apply them to the production D1
pnpm run deploy     # wrangler deploy (`pnpm deploy` is a pnpm command of its own)
                    # run `pnpm db:migrate:remote` BEFORE it when a migration is new: code first breaks pairing
pnpm wrangler d1 execute stridebar --remote --json --command "SELECT athlete_id, enc_tokens FROM athletes LIMIT 3" | node scripts/check-enc-key.mjs
                    # checks production's TOKEN_ENC_KEY is not the tests' key (prints a verdict, never a token)
```

Run `pnpm check && pnpm lint && pnpm test` before every commit. Commits follow Conventional Commits.

## Architecture

- `src/index.ts`: the Worker: `fetch` (router) and `scheduled` (cleanup).
- `src/routes/`: `pair.ts` (bar pairing), `bar.ts` (summary, unlink), `web.ts` (phone pages, sign-in, settings), `strava_oauth.ts`, `webhook.ts`.
- `src/strava/`: `client.ts` (fetch, token refresh, rate-limit headers), `summary.ts` (pure: activities and stats → summary).
- `src/runna/`: `plan.ts` (pure: the Runna calendar feed → a plan), `feed.ts` (fetch, cache, `currentPlan()`).
- `src/store/`: `db.ts` (typed D1 access), `crypto.ts` (AES-GCM, SHA-256, random tokens), `tokens.ts` (an access token, refreshed when about to expire), `forget.ts` (revoke and delete).
- `src/web/`: HTML templates and the texts, in English only. `session.ts`: the `__Host-sid` session and the `__Host-oauth` cookie.
- `migrations/`: D1 schema. `public/`: served as static assets before the Worker (favicon, our icon, the official Strava artwork as unmodified PNGs, the film and its poster, and `static/screens/`, the bar's screens as LED pictures, copied from `video/assets/screens/`). `scripts/subscribe-webhook.ts`: the webhook subscription. `test/`.

## Pairing flow

1. The bar: `POST /pair` (code + device token), then `GET /pair/status` every few seconds.
2. The phone: `GET /` (code form), `POST /connect` (20 codes per IP and hour): checks the code is live, stores a single-use OAuth state that expires with the code, shows the button to Strava's consent page (`/oauth/mobile/authorize` for a phone's User-Agent, `/oauth/authorize` otherwise; `scope=read,activity:read_all`, `redirect_uri=<BASE_URL>/strava/callback`).
3. `GET /strava/callback`: takes the state first (it never serves twice), then: `error` → cancelled page; no `activity:read`/`activity:read_all` in `scope` → page explaining why; pair code expired meanwhile → page asking for the new code, without spending the authorization code; otherwise `POST https://www.strava.com/oauth/token`. A 403 that mentions the athlete limit → beta page. On success the tokens are sealed (`sealTokens()`: AES-GCM, fresh IV, the athlete id as additional data) and `linkAthlete()` stores the athlete, links the bar and deletes the pair code in one batch.

## Sign-in flow (settings)

The optional Runna plan is saved on a page of the site, so the athlete signs in with Strava, with no bar involved.

1. `GET /signin` (20 per IP and hour): stores a single-use OAuth state of kind `signin` (10 minutes), sets `__Host-oauth` (10 minutes, the state's value) and answers 302 to Strava's consent page (the settings page shows the button that leads here). The pairing's `POST /connect` sets that cookie too. `GET /signin` and `GET /settings` opened on another host than `BASE_URL`'s (the workers.dev address) answer 302 to the same path on `BASE_URL`'s origin first: `__Host-` cookies stay on the host that set them. The bar's API answers on both hosts.
2. `GET /strava/callback`: a `signin` state goes to `signIn()`. A browser without the cookie gets no session (login CSRF). An athlete we do not know (no row, or no bar): the exchange just took one of the app's capped Strava athlete slots, so the fresh token is revoked (`revokeOrQueue()`) and nothing else is stored. Otherwise a session opens: `__Host-sid` (1 hour, Secure, HttpOnly, SameSite=Lax), the SHA-256 of its token in `web_sessions`. Pairing a bar from the same browser opens one too.
3. `GET /settings`, `POST /settings/runna` (10 saves per athlete and hour), `POST /settings/runna/delete`, `POST /signout`: the URL must match `RUNNA_URL`; same-origin checked (`sameOrigin()`: `Sec-Fetch-Site: same-origin`, else an `Origin` exactly `BASE_URL`'s; our pages are `no-referrer`, so browsers post their forms with `Origin: null`), a refused post gets a 403 page; each write is one batch.

Tables of `migrations/0002_runna.sql` (run `pnpm db:migrate`, and for production `pnpm db:migrate:remote` BEFORE `pnpm run deploy`: the new code deployed on the old schema breaks pairing, its INSERT of `oauth_states.kind` fails, and `forgetAthlete()`'s batch fails on the missing tables): `oauth_states.kind` (`pair` or `signin`), `athletes.enc_runna_url` (sealed like the tokens), `web_sessions` (token hash, athlete, expiry), `plans` (the parsed plan, ETag, expiry).

## Runna plan

Optional. The athlete saves the link of their Runna calendar (`https://cal.runna.com/<hex>.ics`, the only form accepted, in the Runna app: copy calendar link); the Worker reads it, never Runna's API.

- `src/runna/feed.ts`: `fetchFeed()` is a conditional GET (`If-None-Match`), 5 s timeout, no redirect, refused above 1 MB. `currentPlan()` caches the parsed plan in D1 `plans` for `PLAN_TTL_MS` (1 hour). A failing or unreadable feed keeps the old plan, or stores the mark `FAILED_MARK` when there was none, and is retried at most hourly. 403, 404 or 410 drops the plan and stores `GONE_MARK` for an hour (Runna turned the calendar off; the settings page says so); a mark holds no workout and gives a `null` plan. `bar.ts` asks for the plan while Strava answers, and awaits it before any return. It never throws: a Runna failure cannot fail a summary.
- `src/runna/plan.ts` (pure): `decodeFeed()` unfolds at byte level, `parseRunnaFeed()` keeps for each upcoming workout the date, week, type, distance (miles → km) and estimated duration, and counts the completed plan workouts. Nothing from the descriptions is kept. `planView()` gives the summary's `plan` for today in the feed's time zone.
- The webhook's activity event expires the plan cache, so the next summary reads the feed again.
- `plan` in the summary: `next` (`date`, `week`, `type`, `km`, `duration_s`), `race` (`date`, `km`, `days`), `week` (`index`, `total`), `progress` (`done`, `total`); `null` without Runna or without a readable feed.
- Deleted with the athlete (`forgetAthlete()` also deletes sessions and the plan), by Settings → Remove, and by the cron for expired sessions; `plans` rows outlive `expires_at` on purpose, a stale plan serves when the feed is down.

## Summary

`GET /bar/summary?sport=run|ride|all` (`src/routes/bar.ts`): 401 unknown bar, 409 not paired, 400 unknown sport. A cached summary (D1 `summaries`, 15 minutes) is served as is. Otherwise:

1. An access token: refreshed when it expires within 5 minutes. The new pair is stored only if the row's `version` did not move (`updateTokens()`); if it did, another request refreshed first and its tokens are read back. A refresh refused with 400/401, or a 401 on the activities, means the athlete revoked the app: `forgetAthlete()` deletes the athlete, their caches and their bars, which get 401 and pair again.
2. `GET /athlete/activities?after=<windowStart(), minus two days>&per_page=200`, page after page (10 at most). If none is of the sport, one more page `before` that date, for the last activity.
3. `buildSummary()` (`src/strava/summary.ts`, pure): the athlete's today is taken from the `utc_offset` of their newest activity (the API contract does not carry the bar's time zone); week and year go by `start_date_local`. The year comes from the activity list, not from `/athletes/{id}/stats`, which skips private activities.

Fields added to the original contract, for the bar's charts (additive: a bar on 0.1.0 ignores them, and a summary cached before them lacks them for up to 15 minutes): `days` (km of each day of the ISO week, Monday first), `weeks` (km of the last 12 ISO weeks, oldest first), `streak` (`weeks` in a row with an activity, `more` when it reaches back past the activities fetched), `month` (`km`, `count`, `elev_m`, `moving_s`), `month_days` (km of each day of the month), `months` (km of each month of the year), `ytd.elev_m`, `ytd.moving_s`, `ytd.longest_km`, `ytd.longest_date`, `last.pr_count`, `last.achievements`, `last.kudos`, `plan` (see Runna plan). The activities are fetched from `windowStart()`: the 12 weeks' first Monday or January 1st, whichever is earlier.

On a Strava 429 or failure, the last cached summary is served however old (the hourly cron deletes it an hour after it expired), else 503 `strava_unavailable`.

## Unlinking and purge

- `DELETE /bar/device` (`src/routes/bar.ts`): 204, the bar and its pair codes deleted; 401 for a bar the backend does not know. If it was the athlete's last bar, `revokeAndForget()` (`src/store/forget.ts`) revokes the app's access with `POST https://www.strava.com/oauth/revoke` (Basic `client_id:client_secret`, the refresh token, one more try on a 503; `/oauth/deauthorize` stops working in June 2027) and deletes the athlete, their caches and bars. The data goes even when Strava cannot be reached: then `revokeOrQueue()` keeps the revocation in `pending_revocations` (`migrations/0003`: the refresh token sealed like the tokens), so an authorization we no longer want does not hold a slot for good; a refusal (400/401) means the access is already gone and keeps nothing.
- The hourly cron (`src/cron.ts`, not in `index.ts`: a module's named exports are runtime entrypoints): expired rows, bars still unpaired after a day, and athletes left without a bar for a day (a connection whose pair code expired on the way), revoked and forgotten, 10 per run; then kept revocations tried again (`retryRevocations()`), 10 per run, given up after 7 days; `linkAthlete()` drops the athlete's kept revocation, which would cut the new access.
- A revocation that comes from Strava (the webhook, or a refresh refused) only deletes: the access is already gone.

## Webhook and branding

- `GET /strava/webhook` echoes `hub.challenge` when `hub.verify_token` matches `STRAVA_WEBHOOK_VERIFY_TOKEN` (compared in constant time). `POST /strava/webhook` answers 200 at once and does its work in `waitUntil`: an activity event drops the athlete's cached summaries, `updates.authorized == "false"` is only a hint: Strava does not sign events and athlete ids are public, so anyone could post one. `forgetIfRevoked()` forgets the athlete only once Strava refuses their token (`GET /athlete` answers 401, or the refresh is refused); if Strava cannot say, the athlete is kept and the next summary's 401 forgets them. One check per athlete every 15 minutes, however many events arrive; unknown athletes cost no call. Once `STRAVA_WEBHOOK_SUBSCRIPTION_ID` is set, events of any other subscription are dropped too.
- `pnpm webhook create | list | delete <id>` (reads `.env.webhook`, git-ignored). `create` needs the Worker deployed with the verify token, since Strava checks the callback first.
- Brand rules: our name and icon come first on every page; the official "Connect with Strava" button and "Powered by Strava" logo (black, or white in dark mode, through `<picture>`), unmodified, never bigger than ours. "Strava" never appears in our app's name or icon.
- `/privacy` (`src/web/privacy.ts`): required for Strava's review. Keep it true to what the code does.

## Tests and local runs

- Tests call the Worker through `exports.default.fetch`; Strava is faked with `vi.spyOn(globalThis, "fetch")` (see `test/oauth.test.ts`). `vitest.config.ts` sets test-only values for the secrets.
- The local D1 lives in `.wrangler/` under the database id: after a change of id, `pnpm db:migrate` again.
- `pnpm dev` reads the secrets from `.dev.vars` (git-ignored): `STRAVA_CLIENT_ID`, `STRAVA_CLIENT_SECRET`, `TOKEN_ENC_KEY` (`openssl rand -base64 32`), and `BASE_URL=http://localhost:8787`, which overrides the production address of `wrangler.jsonc`. With a fake client id the pages work up to Strava's consent page.

The API the bar calls is fixed (see the app repo, busy-stride-bar): `POST /pair`, `GET /pair/status`, `GET /bar/summary`, `DELETE /bar/device`. Do not change a field or a status code without asking.

## Security rules

- Never log a secret, a Strava token, a device token, an OAuth code or a pair code. Log ids and outcomes only.
- Strava tokens are encrypted with AES-GCM (key `TOKEN_ENC_KEY`), a fresh random IV on every write.
- Device tokens are stored as SHA-256 hashes only. Pair codes and OAuth states are single use and expire after 10 minutes.
- Compare secrets (webhook verify token) in constant time.
- HTML pages get a strict CSP, `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`.
- Secrets live in Cloudflare (`wrangler secret put`) and, locally, in `.dev.vars`, which is never committed.

## Platform notes

- D1 has no TTL: every expiring row has an `expires_at` column, checked on read, and the cron deletes expired rows.
- D1 has no interactive transactions: single-use claims are conditional `UPDATE … WHERE … RETURNING` or `DELETE … RETURNING`, and multi-statement writes go through `batch()`, which is one transaction.
- Free plan: 10 ms of CPU per request (waiting on fetch or D1 does not count), 50 subrequests and 50 D1 queries per request, 100,000 requests a day.
- Strava: a new app connects 1 athlete, 10 after the self-serve upgrade in the API settings, more only after Strava's review. `GET /athletes/{id}/stats` only counts activities visible to Everyone. The refresh token changes on refresh and the old one stops working at once.
