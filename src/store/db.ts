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

/** An OAuth round trip starting from `code`: it ends when the code does, 10 minutes at most. */
export async function createOAuthState(db: D1Database, state: string, code: string, expiresAt: number): Promise<void> {
  await db
    .prepare("INSERT INTO oauth_states (state, pair_code, expires_at) VALUES (?1, ?2, ?3)")
    .bind(state, code, expiresAt)
    .run();
}

/** Takes a state, once: the pair code it was made for, or null if it is unknown, used or expired. */
export async function takeOAuthState(db: D1Database, state: string, now: number): Promise<string | null> {
  const row = await db
    .prepare("DELETE FROM oauth_states WHERE state = ?1 RETURNING pair_code, expires_at")
    .bind(state)
    .first<{ pair_code: string; expires_at: number }>();
  if (row === null || row.expires_at <= now) return null;
  return row.pair_code;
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
  ]);
  return results[1]?.meta.changes === 1;
}

/** Deletes every row past its expiry. Run by the hourly cron. */
export async function cleanup(db: D1Database, now: number): Promise<void> {
  await db.batch([
    db.prepare("DELETE FROM pair_codes WHERE expires_at <= ?1").bind(now),
    db.prepare("DELETE FROM oauth_states WHERE expires_at <= ?1").bind(now),
    db.prepare("DELETE FROM summaries WHERE expires_at <= ?1").bind(now),
    db.prepare("DELETE FROM rate_limits WHERE expires_at <= ?1").bind(now),
  ]);
}
