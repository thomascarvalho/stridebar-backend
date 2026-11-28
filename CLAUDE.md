# Stride Bar backend

The backend of Stride Bar, a BUSY Bar app that shows a runner's or a rider's Strava stats. It pairs a bar with a Strava account the way a TV pairs with a code, holds the Strava OAuth client secret and the athletes' tokens, and serves each bar a JSON summary of a few hundred bytes. It is the only place those secrets exist. Private repository.

Runs on Cloudflare Workers, at its workers.dev address for now (no custom domain: the DNS of thomascarvalho.com is not on Cloudflare), with D1 for storage and a Cron Trigger for cleanup.

## Commands

```sh
pnpm install
pnpm dev            # wrangler dev, local Worker and local D1 on http://localhost:8787
pnpm test           # vitest
pnpm check          # tsc --noEmit
pnpm lint           # biome lint
pnpm fmt            # biome format --write
pnpm db:migrate     # apply migrations to the local D1; add --remote for production
```

Run `pnpm check && pnpm lint && pnpm test` before every commit. Commits follow Conventional Commits.

## Architecture

- `src/index.ts`: the Worker: `fetch` (router) and `scheduled` (cleanup).
- `src/routes/`: `pair.ts` (bar pairing), `bar.ts` (summary, unlink), `web.ts` (phone pages), `strava_oauth.ts`, `webhook.ts`.
- `src/strava/`: `client.ts` (fetch, token refresh, rate-limit headers), `summary.ts` (pure: activities and stats → summary).
- `src/store/`: `db.ts` (typed D1 access), `crypto.ts` (AES-GCM, SHA-256, random tokens).
- `src/web/`: HTML templates and the FR/EN texts.
- `migrations/`: D1 schema. `static/`: official Strava assets, favicon. `scripts/`: webhook subscription. `test/`.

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
