-- 026 · Built-in Flux Sync ------------------------------------------------------
-- The server speaks the Flux Sync protocol (docs/SYNC.md) for its own accounts.
-- One row per (user, kind, key); `seq` is a per-user counter bumped on every
-- accepted write, so a pull is one indexed range scan.

CREATE TABLE IF NOT EXISTS sync_users (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS sync_records (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  key TEXT NOT NULL,
  value TEXT,
  deleted INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  device_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  PRIMARY KEY (user_id, kind, key)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS sync_records_user_seq ON sync_records(user_id, seq);

-- Pending device sign-ins (RFC 8628 style). Rows live for ten minutes.
CREATE TABLE IF NOT EXISTS sync_device_codes (
  device_code_hash TEXT PRIMARY KEY,
  user_code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sync_device_codes_expiry ON sync_device_codes(expires_at);
