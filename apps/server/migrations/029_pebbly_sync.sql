CREATE TABLE IF NOT EXISTS pebbly_links (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  token TEXT NOT NULL,
  linked_at INTEGER NOT NULL,
  last_sync_at INTEGER,
  last_error TEXT
);

CREATE TABLE IF NOT EXISTS pebbly_sync_state (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tmdb_type TEXT NOT NULL,
  tmdb_id INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, tmdb_type, tmdb_id)
);
