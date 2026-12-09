-- 027 · Per-user learned intro/recap skip behavior ----------------------------
-- Tracks how often each user skips or watches intros and recaps per series so
-- clients can automatically count down and skip after repeated skips, while
-- letting the user override and watch the intro at any time.

CREATE TABLE IF NOT EXISTS user_skip_behavior (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  series_key TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('intro', 'recap')),
  skip_count INTEGER NOT NULL DEFAULT 0,
  watch_count INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, series_key, kind)
);
