UPDATE account_category_profile_fields
SET enabled = 0, updated_at = datetime('now')
WHERE account_category = 'SP';

UPDATE account_category_profile_fields
SET enabled = 1, updated_at = datetime('now')
WHERE account_category = 'SP'
  AND field_name IN ('companyName', 'contractResponsibleName', 'projectName', 'workPattern', 'statutoryHoliday');

UPDATE account_category_profile_fields
SET enabled = 1, updated_at = datetime('now')
WHERE account_category IN ('ABC', 'Bees', 'ABCS');
