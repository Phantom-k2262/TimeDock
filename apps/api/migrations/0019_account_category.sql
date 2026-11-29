PRAGMA foreign_keys = ON;

ALTER TABLE users ADD COLUMN account_category TEXT CHECK (account_category IN ('ABC', 'Bees', 'ABCS', 'SP'));
