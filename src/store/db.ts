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
  const row = await db
    .prepare("SELECT device_hash FROM pair_codes WHERE code = ?1 AND expires_at > ?2")
    .bind(code, now)
    .first<{ device_hash: string }>();
  return row?.device_hash ?? null;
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
