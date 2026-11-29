-- Expense input templates are personal data.  They are intentionally separate
-- from the administrator-managed Excel `templates` table.
CREATE TABLE expense_templates (
  id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL REFERENCES users(id),
  name TEXT NOT NULL,
  draft_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(owner_user_id, name)
);

CREATE INDEX idx_expense_templates_owner
  ON expense_templates(owner_user_id, updated_at DESC);
