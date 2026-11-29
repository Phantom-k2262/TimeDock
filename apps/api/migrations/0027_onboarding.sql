CREATE TABLE IF NOT EXISTS user_onboarding (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  required INTEGER NOT NULL DEFAULT 0 CHECK (required IN (0, 1)),
  status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('pending', 'in_progress', 'deferred', 'completed')),
  current_step TEXT NOT NULL DEFAULT '',
  started_at TEXT,
  completed_at TEXT,
  tour_version TEXT NOT NULL DEFAULT 'v1',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_user_onboarding_status ON user_onboarding(enabled, status);

-- Existing accounts must not unexpectedly see a new first-login tour.
INSERT OR IGNORE INTO user_onboarding
  (user_id, enabled, required, status, current_step, started_at, completed_at, tour_version, created_at, updated_at)
SELECT id, 0, 0, 'completed', '', NULL, NULL, 'v1', COALESCE(created_at, CURRENT_TIMESTAMP), CURRENT_TIMESTAMP
FROM users;
