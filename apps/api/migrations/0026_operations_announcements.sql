PRAGMA foreign_keys = ON;

CREATE TABLE maintenance_schedules (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  starts_at TEXT NOT NULL,
  ends_at TEXT NOT NULL,
  message TEXT NOT NULL,
  auto_announce INTEGER NOT NULL DEFAULT 0 CHECK (auto_announce IN (0,1)),
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','running','completed','cancelled')),
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_maintenance_window ON maintenance_schedules(starts_at, ends_at, status);

CREATE TABLE announcements (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('general','attendance','system','maintenance')),
  importance TEXT NOT NULL DEFAULT 'normal' CHECK (importance IN ('normal','important')),
  audience_json TEXT NOT NULL,
  publish_at TEXT NOT NULL,
  expires_at TEXT,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','scheduled','published','withdrawn')),
  created_by TEXT NOT NULL REFERENCES users(id),
  maintenance_id TEXT REFERENCES maintenance_schedules(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_announcements_publish ON announcements(status, publish_at, expires_at);

CREATE TABLE announcement_targets (
  announcement_id TEXT NOT NULL REFERENCES announcements(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  PRIMARY KEY (announcement_id, user_id)
);
CREATE INDEX idx_announcement_targets_user ON announcement_targets(user_id, announcement_id);

CREATE TABLE site_notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  announcement_id TEXT REFERENCES announcements(id),
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  link TEXT NOT NULL DEFAULT '/announcements',
  read_at TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(user_id, announcement_id)
);
CREATE INDEX idx_site_notifications_user ON site_notifications(user_id, read_at, created_at);
