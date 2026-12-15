// The hourly cron. Kept out of index.ts: a module's named exports are entrypoints to the Workers runtime.

import type { Env } from "./env.ts";
import { cleanup, orphanAthletes, purgeUnpairedDevices } from "./store/db.ts";
import { retryRevocations, revokeAndForget } from "./store/forget.ts";

const DAY_MS = 86_400_000;

/**
 * The hourly cron: expired rows go, bars that never finished pairing go after a day, and an
 * athlete left without a bar (a connection whose pair code expired on the way) is revoked and
 * forgotten after a day. Revocations Strava could not take are tried again.
 */
export async function hourly(env: Env, now: number): Promise<void> {
  await cleanup(env.DB, now);
  const purged = await purgeUnpairedDevices(env.DB, now - DAY_MS);
  if (purged > 0) console.info(`cron: ${purged} unpaired bars deleted`);
  for (const athlete of await orphanAthletes(env.DB, now - DAY_MS)) await revokeAndForget(env, athlete.athleteId);
  await retryRevocations(env, now);
}
