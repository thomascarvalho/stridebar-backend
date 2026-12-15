// Typed access to D1. Every function takes `now` (epoch ms), so expiry is testable without a clock.

export const PAIR_TTL_MS = 10 * 60_000;

export interface DeviceStatus {
  athleteId: number | null;
  firstname: string | null;
  /** When the device's latest pair code expires; null if it never had one. */
  codeExpiresAt: number | null;
}

/**
 * Counts one more request in `bucket` and says how many there have been, this one included.
 * One statement, so concurrent requests cannot both read the same count.
 */
export async function hit(db: D1Database, bucket: string, expiresAt: number): Promise<number> {
  const row = await db
    .prepare(
      `INSERT INTO rate_limits (bucket, count, expires_at) VALUES (?1, 1, ?2)
       ON CONFLICT (bucket) DO UPDATE SET count = count + 1
       RETURNING count`,
    )
    .bind(bucket, expiresAt)
    .first<{ count: number }>();
  return row?.count ?? 1;
}

export async function createDevice(db: D1Database, deviceHash: string, now: number): Promise<void> {
  await db
    .prepare("INSERT INTO devices (device_hash, athlete_id, created_at, last_seen_at) VALUES (?1, NULL, ?2, ?2)")
    .bind(deviceHash, now)
    .run();
}

/**
 * Takes `code` for `deviceHash` if no live pairing holds it: a row left by an expired one is
 * taken over. Returns false when the code is in use, and the caller draws another.
 */
export async function claimPairCode(db: D1Database, code: string, deviceHash: string, now: number): Promise<boolean> {
  const result = await db
    .prepare(
      `INSERT INTO pair_codes (code, device_hash, created_at, expires_at) VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT (code) DO UPDATE SET device_hash = excluded.device_hash, created_at = excluded.created_at,
         expires_at = excluded.expires_at
       WHERE pair_codes.expires_at <= ?3`,
    )
    .bind(code, deviceHash, now, now + PAIR_TTL_MS)
    .run();
  return result.meta.changes === 1;
}

export async function deviceStatus(db: D1Database, deviceHash: string): Promise<DeviceStatus | null> {
  const row = await db
    .prepare(
      `SELECT d.athlete_id AS athleteId, a.firstname AS firstname,
         (SELECT MAX(p.expires_at) FROM pair_codes p WHERE p.device_hash = d.device_hash) AS codeExpiresAt
       FROM devices d LEFT JOIN athletes a ON a.athlete_id = d.athlete_id
       WHERE d.device_hash = ?1`,
    )
    .bind(deviceHash)
    .first<DeviceStatus>();
  return row ?? null;
}

/** The device a live pair code belongs to, or null if the code is unknown or expired. */
export async function findPairCode(db: D1Database, code: string, now: number): Promise<string | null> {
  return (await livePairCode(db, code, now))?.deviceHash ?? null;
}

/** A live pair code: its device and when it expires. */
export async function livePairCode(
  db: D1Database,
  code: string,
  now: number,
): Promise<{ deviceHash: string; expiresAt: number } | null> {
  const row = await db
    .prepare(
      "SELECT device_hash AS deviceHash, expires_at AS expiresAt FROM pair_codes WHERE code = ?1 AND expires_at > ?2",
    )
    .bind(code, now)
    .first<{ deviceHash: string; expiresAt: number }>();
  return row ?? null;
}

/**
 * An OAuth round trip: a bar pairing starting from `code` (it ends when the code does, 10 minutes
 * at most), or a sign-in to the web page, which has no code (`""`).
 */
export async function createOAuthState(
  db: D1Database,
  state: string,
  code: string,
  expiresAt: number,
  kind: "pair" | "signin" = "pair",
): Promise<void> {
  await db
    .prepare("INSERT INTO oauth_states (state, pair_code, expires_at, kind) VALUES (?1, ?2, ?3, ?4)")
    .bind(state, code, expiresAt, kind)
    .run();
}

/** Takes a state, once: its kind and the pair code it was made for, or null if it is unknown, used or expired. */
export async function takeOAuthState(
  db: D1Database,
  state: string,
  now: number,
): Promise<{ kind: "pair" | "signin"; pairCode: string } | null> {
  const row = await db
    .prepare("DELETE FROM oauth_states WHERE state = ?1 RETURNING pair_code, expires_at, kind")
    .bind(state)
    .first<{ pair_code: string; expires_at: number; kind: "pair" | "signin" }>();
  if (row === null || row.expires_at <= now) return null;
  return { kind: row.kind, pairCode: row.pair_code };
}

export interface Athlete {
  athleteId: number;
  encTokens: string;
  /** When the access token expires, epoch ms. */
  expiresAt: number;
  scope: string;
  firstname: string;
}

/**
 * Stores the athlete (a new connection replaces the tokens of an old one), links the bar the pair
 * code belongs to and uses the code up: one transaction. False when the code expired meanwhile,
 * in which case no bar is linked.
 */
export async function linkAthlete(db: D1Database, athlete: Athlete, code: string, now: number): Promise<boolean> {
  const results = await db.batch([
    db
      .prepare(
        `INSERT INTO athletes (athlete_id, enc_tokens, expires_at, scope, firstname, created_at, version)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0)
         ON CONFLICT (athlete_id) DO UPDATE SET enc_tokens = excluded.enc_tokens, expires_at = excluded.expires_at,
           scope = excluded.scope, firstname = excluded.firstname, version = athletes.version + 1`,
      )
      .bind(athlete.athleteId, athlete.encTokens, athlete.expiresAt, athlete.scope, athlete.firstname, now),
    db
      .prepare(
        `UPDATE devices SET athlete_id = ?1, last_seen_at = ?2
         WHERE device_hash = (SELECT device_hash FROM pair_codes WHERE code = ?3 AND expires_at > ?2)`,
      )
      .bind(athlete.athleteId, now, code),
    db.prepare("DELETE FROM pair_codes WHERE code = ?1").bind(code),
    // A summary cached for an earlier connection of the same athlete may count other activities.
    db.prepare("DELETE FROM summaries WHERE athlete_id = ?1").bind(athlete.athleteId),
    // A revocation kept from an earlier connection would cut this one.
    db.prepare("DELETE FROM pending_revocations WHERE athlete_id = ?1").bind(athlete.athleteId),
  ]);
  return results[1]?.meta.changes === 1;
}

/** The athlete a bar is linked to: null for an unknown bar, `athleteId: null` for one not paired yet. */
export async function deviceLink(
  db: D1Database,
  deviceHash: string,
): Promise<{ athleteId: number | null; lastSeenAt: number } | null> {
  const row = await db
    .prepare("SELECT athlete_id AS athleteId, last_seen_at AS lastSeenAt FROM devices WHERE device_hash = ?1")
    .bind(deviceHash)
    .first<{ athleteId: number | null; lastSeenAt: number }>();
  return row ?? null;
}

/** Notes that a bar asked for its summary: once an hour at most, to keep writes rare. */
export async function touchDevice(db: D1Database, deviceHash: string, now: number): Promise<void> {
  await db
    .prepare("UPDATE devices SET last_seen_at = ?2 WHERE device_hash = ?1 AND last_seen_at < ?3")
    .bind(deviceHash, now, now - 3_600_000)
    .run();
}

export interface AthleteRow extends Athlete {
  version: number;
}

export async function getAthlete(db: D1Database, athleteId: number): Promise<AthleteRow | null> {
  const row = await db
    .prepare(
      `SELECT athlete_id AS athleteId, enc_tokens AS encTokens, expires_at AS expiresAt, scope, firstname, version
       FROM athletes WHERE athlete_id = ?1`,
    )
    .bind(athleteId)
    .first<AthleteRow>();
  return row ?? null;
}

/**
 * Stores refreshed tokens if nobody else did since `version` was read. False when another
 * request refreshed them first: its tokens are the good ones, the caller reads them again.
 */
export async function updateTokens(
  db: D1Database,
  athleteId: number,
  version: number,
  encTokens: string,
  expiresAt: number,
): Promise<boolean> {
  const result = await db
    .prepare(
      "UPDATE athletes SET enc_tokens = ?3, expires_at = ?4, version = version + 1 WHERE athlete_id = ?1 AND version = ?2",
    )
    .bind(athleteId, version, encTokens, expiresAt)
    .run();
  return result.meta.changes === 1;
}

/** The cached summary, fresh or not: a stale one still serves while Strava is unavailable. */
export async function cachedSummary(
  db: D1Database,
  athleteId: number,
  sport: string,
): Promise<{ json: string; expiresAt: number } | null> {
  const row = await db
    .prepare("SELECT json, expires_at AS expiresAt FROM summaries WHERE athlete_id = ?1 AND sport = ?2")
    .bind(athleteId, sport)
    .first<{ json: string; expiresAt: number }>();
  return row ?? null;
}

export async function storeSummary(
  db: D1Database,
  athleteId: number,
  sport: string,
  json: string,
  expiresAt: number,
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO summaries (athlete_id, sport, json, expires_at) VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT (athlete_id, sport) DO UPDATE SET json = excluded.json, expires_at = excluded.expires_at`,
    )
    .bind(athleteId, sport, json, expiresAt)
    .run();
}

/** Drops an athlete's cached summaries: the next request reads Strava again. */
export async function dropSummaries(db: D1Database, athleteId: number): Promise<void> {
  await db.prepare("DELETE FROM summaries WHERE athlete_id = ?1").bind(athleteId).run();
}

/** Forgets an athlete: their tokens, their caches, and the bars linked to them, which then get 401 and pair again. */
export async function forgetAthlete(db: D1Database, athleteId: number): Promise<void> {
  await db.batch([
    db.prepare("DELETE FROM devices WHERE athlete_id = ?1").bind(athleteId),
    db.prepare("DELETE FROM summaries WHERE athlete_id = ?1").bind(athleteId),
    db.prepare("DELETE FROM web_sessions WHERE athlete_id = ?1").bind(athleteId),
    db.prepare("DELETE FROM plans WHERE athlete_id = ?1").bind(athleteId),
    db.prepare("DELETE FROM athletes WHERE athlete_id = ?1").bind(athleteId),
  ]);
}

/** Deletes a bar and its pair codes. Returns the athlete it was linked to, if any, and how many bars that athlete still has. */
export async function deleteDevice(
  db: D1Database,
  deviceHash: string,
): Promise<{ athleteId: number | null; remaining: number } | null> {
  const results = await db.batch([
    db.prepare("DELETE FROM devices WHERE device_hash = ?1 RETURNING athlete_id AS athleteId").bind(deviceHash),
    db.prepare("DELETE FROM pair_codes WHERE device_hash = ?1").bind(deviceHash),
  ]);
  const row = (results[0]?.results as { athleteId: number | null }[] | undefined)?.[0];
  if (row === undefined) return null;
  if (row.athleteId === null) return { athleteId: null, remaining: 0 };
  const left = await db
    .prepare("SELECT COUNT(*) AS n FROM devices WHERE athlete_id = ?1")
    .bind(row.athleteId)
    .first<{ n: number }>();
  return { athleteId: row.athleteId, remaining: left?.n ?? 0 };
}

/** Athletes no bar is linked to any more, connected before `before`: their access is revoked and they are forgotten. */
export async function orphanAthletes(db: D1Database, before: number): Promise<AthleteRow[]> {
  const rows = await db
    .prepare(
      `SELECT athlete_id AS athleteId, enc_tokens AS encTokens, expires_at AS expiresAt, scope, firstname, version FROM athletes a
       WHERE a.created_at < ?1 AND NOT EXISTS (SELECT 1 FROM devices d WHERE d.athlete_id = a.athlete_id)
       LIMIT 10`,
    )
    .bind(before)
    .all<AthleteRow>();
  return rows.results;
}

/** Bars that never finished pairing, created before `before`. */
export async function purgeUnpairedDevices(db: D1Database, before: number): Promise<number> {
  const result = await db
    .prepare("DELETE FROM devices WHERE athlete_id IS NULL AND created_at < ?1")
    .bind(before)
    .run();
  return result.meta.changes;
}

/** Deletes every row past its expiry. Run by the hourly cron. */
export async function cleanup(db: D1Database, now: number): Promise<void> {
  await db.batch([
    db.prepare("DELETE FROM pair_codes WHERE expires_at <= ?1").bind(now),
    db.prepare("DELETE FROM oauth_states WHERE expires_at <= ?1").bind(now),
    db.prepare("DELETE FROM summaries WHERE expires_at <= ?1").bind(now),
    db.prepare("DELETE FROM rate_limits WHERE expires_at <= ?1").bind(now),
    db.prepare("DELETE FROM web_sessions WHERE expires_at <= ?1").bind(now),
  ]);
}

/** Starts a web session: `tokenHash` is the SHA-256 of the cookie's token. */
export async function createSession(
  db: D1Database,
  tokenHash: string,
  athleteId: number,
  expiresAt: number,
): Promise<void> {
  await db
    .prepare("INSERT INTO web_sessions (token_hash, athlete_id, expires_at) VALUES (?1, ?2, ?3)")
    .bind(tokenHash, athleteId, expiresAt)
    .run();
}

/** The athlete a live session belongs to, or null if it is unknown or expired. */
export async function sessionAthlete(db: D1Database, tokenHash: string, now: number): Promise<number | null> {
  const row = await db
    .prepare("SELECT athlete_id AS athleteId FROM web_sessions WHERE token_hash = ?1 AND expires_at > ?2")
    .bind(tokenHash, now)
    .first<{ athleteId: number }>();
  return row?.athleteId ?? null;
}

export async function deleteSession(db: D1Database, tokenHash: string): Promise<void> {
  await db.prepare("DELETE FROM web_sessions WHERE token_hash = ?1").bind(tokenHash).run();
}

/** How many bars are linked to the athlete. */
export async function linkedBars(db: D1Database, athleteId: number): Promise<number> {
  const row = await db
    .prepare("SELECT COUNT(*) AS n FROM devices WHERE athlete_id = ?1")
    .bind(athleteId)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

/** Saves the athlete's sealed Runna URL, or clears it with null. */
export async function setRunnaUrl(db: D1Database, athleteId: number, sealed: string | null): Promise<void> {
  await db.prepare("UPDATE athletes SET enc_runna_url = ?2 WHERE athlete_id = ?1").bind(athleteId, sealed).run();
}

/** The athlete's sealed Runna URL, or null if none is saved. */
export async function getRunnaUrl(db: D1Database, athleteId: number): Promise<string | null> {
  const row = await db
    .prepare("SELECT enc_runna_url AS sealed FROM athletes WHERE athlete_id = ?1")
    .bind(athleteId)
    .first<{ sealed: string | null }>();
  return row?.sealed ?? null;
}

/** The cached plan, fresh or not: a stale one still serves while the feed is unreachable. */
export async function getPlanCache(
  db: D1Database,
  athleteId: number,
): Promise<{ json: string; etag: string | null; expiresAt: number } | null> {
  const row = await db
    .prepare("SELECT json, etag, expires_at AS expiresAt FROM plans WHERE athlete_id = ?1")
    .bind(athleteId)
    .first<{ json: string; etag: string | null; expiresAt: number }>();
  return row ?? null;
}

export async function storePlanCache(
  db: D1Database,
  athleteId: number,
  json: string,
  etag: string | null,
  expiresAt: number,
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO plans (athlete_id, json, etag, expires_at) VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT (athlete_id) DO UPDATE SET json = excluded.json, etag = excluded.etag,
         expires_at = excluded.expires_at`,
    )
    .bind(athleteId, json, etag, expiresAt)
    .run();
}

export async function deletePlanCache(db: D1Database, athleteId: number): Promise<void> {
  await db.prepare("DELETE FROM plans WHERE athlete_id = ?1").bind(athleteId).run();
}

/** Marks the cached plan stale, so the next read asks the feed again; the plan itself is kept. */
export async function expirePlanCache(db: D1Database, athleteId: number): Promise<void> {
  await db.prepare("UPDATE plans SET expires_at = 0 WHERE athlete_id = ?1").bind(athleteId).run();
}

/** Saves a Runna calendar in one transaction: its plan, its sealed URL, and the summaries dropped. */
export async function saveRunna(
  db: D1Database,
  athleteId: number,
  sealedUrl: string,
  feedJson: string,
  etag: string | null,
  expiresAt: number,
): Promise<void> {
  await db.batch([
    db
      .prepare(
        `INSERT INTO plans (athlete_id, json, etag, expires_at) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT (athlete_id) DO UPDATE SET json = excluded.json, etag = excluded.etag,
           expires_at = excluded.expires_at`,
      )
      .bind(athleteId, feedJson, etag, expiresAt),
    db.prepare("UPDATE athletes SET enc_runna_url = ?2 WHERE athlete_id = ?1").bind(athleteId, sealedUrl),
    db.prepare("DELETE FROM summaries WHERE athlete_id = ?1").bind(athleteId),
  ]);
}

/** Forgets a Runna calendar in one transaction: the URL, its plan, and the summaries that showed it. */
export async function removeRunna(db: D1Database, athleteId: number): Promise<void> {
  await db.batch([
    db.prepare("UPDATE athletes SET enc_runna_url = NULL WHERE athlete_id = ?1").bind(athleteId),
    db.prepare("DELETE FROM plans WHERE athlete_id = ?1").bind(athleteId),
    db.prepare("DELETE FROM summaries WHERE athlete_id = ?1").bind(athleteId),
  ]);
}

/** Keeps a revocation Strava could not take, for the cron; a newer one for the same athlete replaces it. */
export async function keepRevocation(db: D1Database, athleteId: number, encToken: string, now: number): Promise<void> {
  await db
    .prepare(
      `INSERT INTO pending_revocations (athlete_id, enc_token, created_at, attempts) VALUES (?1, ?2, ?3, 0)
       ON CONFLICT (athlete_id) DO UPDATE SET enc_token = excluded.enc_token, created_at = excluded.created_at, attempts = 0`,
    )
    .bind(athleteId, encToken, now)
    .run();
}

/** The kept revocations to try again, 10 at most; those kept before `giveUpBefore` are deleted first. */
export async function duePendingRevocations(
  db: D1Database,
  giveUpBefore: number,
): Promise<{ athleteId: number; encToken: string }[]> {
  await db.prepare("DELETE FROM pending_revocations WHERE created_at < ?1").bind(giveUpBefore).run();
  const rows = await db
    .prepare(
      "SELECT athlete_id AS athleteId, enc_token AS encToken FROM pending_revocations ORDER BY created_at LIMIT 10",
    )
    .all<{ athleteId: number; encToken: string }>();
  return rows.results;
}

export async function retryLater(db: D1Database, athleteId: number): Promise<void> {
  await db
    .prepare("UPDATE pending_revocations SET attempts = attempts + 1 WHERE athlete_id = ?1")
    .bind(athleteId)
    .run();
}

export async function dropRevocation(db: D1Database, athleteId: number): Promise<void> {
  await db.prepare("DELETE FROM pending_revocations WHERE athlete_id = ?1").bind(athleteId).run();
}
