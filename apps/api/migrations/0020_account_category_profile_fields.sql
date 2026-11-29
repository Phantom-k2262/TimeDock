CREATE TABLE IF NOT EXISTS account_category_profile_fields (
  account_category TEXT NOT NULL CHECK (account_category IN ('ABC', 'Bees', 'ABCS', 'SP')),
  field_name TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (account_category, field_name)
);
