-- Audit history must survive physical account deletion.  Keep actor_id as the
-- immutable historical identifier instead of a foreign key to users.
PRAGMA foreign_keys = OFF;

CREATE TABLE audit_events_without_actor_fk (
  id TEXT PRIMARY KEY,
  actor_id TEXT,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  action TEXT NOT NULL,
  details_json TEXT NOT NULL,
  request_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);

INSERT INTO audit_events_without_actor_fk (id, actor_id, entity_type, entity_id, action, details_json, request_id, created_at)
SELECT id, actor_id, entity_type, entity_id, action, details_json, request_id, created_at
FROM audit_events;

DROP TABLE audit_events;
ALTER TABLE audit_events_without_actor_fk RENAME TO audit_events;
CREATE INDEX idx_audit_entity ON audit_events(entity_type, entity_id, created_at);

PRAGMA foreign_keys = ON;
