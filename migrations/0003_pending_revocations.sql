-- A revocation Strava could not take when it was asked (down, or unreachable): the athlete's refresh
-- token, sealed like the tokens (AES-GCM, the athlete id as additional data), kept only until the
-- hourly cron gets it through, and 7 days at most. Without it, an authorization Stride Bar no
-- longer wants would hold one of the app's capped Strava athlete slots. A new pairing of the same
-- athlete drops it: revoking the old token would cut the new access.
CREATE TABLE pending_revocations (
  athlete_id INTEGER PRIMARY KEY,
  enc_token TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0
);
