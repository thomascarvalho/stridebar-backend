-- Stride Bar schema. Times are epoch milliseconds. D1 has no TTL: rows that expire carry
-- expires_at, are checked on every read, and the hourly cron deletes them.

-- A bar waiting to be paired: the code it shows, valid 10 minutes, used once.
CREATE TABLE pair_codes (
  code TEXT PRIMARY KEY,
  device_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX pair_codes_device ON pair_codes (device_hash);

-- An OAuth round trip in progress, tied to the pair code it started from. Used once.
CREATE TABLE oauth_states (
  state TEXT PRIMARY KEY,
  pair_code TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

-- A bar, known by the SHA-256 of its device token. athlete_id stays null until it is paired.
CREATE TABLE devices (
  device_hash TEXT PRIMARY KEY,
  athlete_id INTEGER,
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL
);
CREATE INDEX devices_athlete ON devices (athlete_id);

-- A Strava athlete who connected. Tokens are AES-GCM encrypted; version guards concurrent refreshes.
CREATE TABLE athletes (
  athlete_id INTEGER PRIMARY KEY,
  enc_tokens TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  scope TEXT NOT NULL,
  firstname TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  version INTEGER NOT NULL DEFAULT 0
);

-- A cached summary per athlete and sport, valid 15 minutes, dropped by the webhook.
CREATE TABLE summaries (
  athlete_id INTEGER NOT NULL,
  sport TEXT NOT NULL,
  json TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (athlete_id, sport)
);

-- Request counters, one row per bucket (e.g. "pair:<ip>:<hour>").
CREATE TABLE rate_limits (
  bucket TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
