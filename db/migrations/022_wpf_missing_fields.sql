-- AssetX Enterprise Platform — WPF field parity (schema gaps)
-- Migration ID: 022_wpf_missing_fields
--
-- Why: the WPF reference system stores descriptive/coding fields that the
--      platform does not have yet. They are required to port the legacy screens
--      and to key external imports without inventing values in code.
--
-- What: additive, nullable columns only. No backfill, no defaults, no
--       constraints: existing rows keep NULL until an operator fills them.
--
-- Follow-up (not part of this migration): DTOs, forms and import headers for
-- the new columns. Keeping the schema change separate lets each surface ship
-- independently and keeps this migration reversible.
--
-- Rollback:
--   ALTER TABLE users DROP COLUMN IF EXISTS full_name, DROP COLUMN IF EXISTS department, DROP COLUMN IF EXISTS phone;
--   ALTER TABLE locations DROP COLUMN IF EXISTS responsible_person, DROP COLUMN IF EXISTS contact_info, DROP COLUMN IF EXISTS description;
--   ALTER TABLE asset_models DROP COLUMN IF EXISTS manufacturer, DROP COLUMN IF EXISTS supplier,
--     DROP COLUMN IF EXISTS description, DROP COLUMN IF EXISTS code;
--   ALTER TABLE employees DROP COLUMN IF EXISTS job_title, DROP COLUMN IF EXISTS employee_code;
--   ALTER TABLE statuses DROP COLUMN IF EXISTS code, DROP COLUMN IF EXISTS description;
--   ALTER TABLE asset_categories DROP COLUMN IF EXISTS code;

-- ---------------------------------------------------------------------------
-- 1. Asset categories
-- ---------------------------------------------------------------------------
ALTER TABLE asset_categories
  ADD COLUMN IF NOT EXISTS code text;

-- ---------------------------------------------------------------------------
-- 2. Statuses
-- ---------------------------------------------------------------------------
ALTER TABLE statuses
  ADD COLUMN IF NOT EXISTS code text,
  ADD COLUMN IF NOT EXISTS description text;

-- ---------------------------------------------------------------------------
-- 3. Employees (HR identity used by legacy imports)
-- ---------------------------------------------------------------------------
ALTER TABLE employees
  ADD COLUMN IF NOT EXISTS job_title text,
  ADD COLUMN IF NOT EXISTS employee_code text;

-- ---------------------------------------------------------------------------
-- 4. Asset models
-- ---------------------------------------------------------------------------
ALTER TABLE asset_models
  ADD COLUMN IF NOT EXISTS manufacturer text,
  ADD COLUMN IF NOT EXISTS supplier text,
  ADD COLUMN IF NOT EXISTS description text,
  ADD COLUMN IF NOT EXISTS code text;

-- ---------------------------------------------------------------------------
-- 5. Locations
-- ---------------------------------------------------------------------------
ALTER TABLE locations
  ADD COLUMN IF NOT EXISTS responsible_person text,
  ADD COLUMN IF NOT EXISTS contact_info text,
  ADD COLUMN IF NOT EXISTS description text;

-- ---------------------------------------------------------------------------
-- 6. Users
-- ---------------------------------------------------------------------------
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS full_name text,
  ADD COLUMN IF NOT EXISTS department text,
  ADD COLUMN IF NOT EXISTS phone text;

-- ============================================================================
-- End of migration 022_wpf_missing_fields
-- ============================================================================
