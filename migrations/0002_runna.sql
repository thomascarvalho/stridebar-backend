-- The optional Runna training plan. Times are epoch milliseconds, as in 0001_init.sql.

-- An OAuth round trip is either a bar pairing ('pair', pair_code set) or a sign-in to the
-- web page where the athlete saves their Runna calendar ('signin', pair_code empty).
ALTER TABLE oauth_states ADD COLUMN kind TEXT NOT NULL DEFAULT 'pair';

-- The athlete's Runna calendar URL, AES-GCM sealed like the tokens. Null when none is saved.
ALTER TABLE athletes ADD COLUMN enc_runna_url TEXT;

-- A web session, known by the SHA-256 of its cookie token. Expires after an hour.
CREATE TABLE web_sessions (
  token_hash TEXT PRIMARY KEY,
  athlete_id INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX web_sessions_athlete ON web_sessions (athlete_id);

-- The last plan read from the feed, per athlete. Kept past expires_at on purpose: a stale plan
-- still serves when the feed is unreachable, so the cron does not delete these rows.
CREATE TABLE plans (
  athlete_id INTEGER PRIMARY KEY,
  json TEXT NOT NULL,
  etag TEXT,
  expires_at INTEGER NOT NULL
);
