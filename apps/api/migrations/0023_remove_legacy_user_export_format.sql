-- The per-user export format belonged to the retired export-format admin page.
-- Current report resolution is category policy + templates.export_format.
ALTER TABLE users DROP COLUMN export_format;
