-- ============================================================================
-- AssetX Enterprise Platform — field inventory plan presentation
-- Migration ID: 025_field_inventory_plan_presentation
--
-- Why: Phase 3 lets a saved plan keep its printed column order, visible columns,
--      row height, page orientation and pagination. The plan already stores a
--      hidden-column list; presentation adds the ordering and layout without
--      changing any existing row or column.
--
-- What: one nullable-object JSONB column with an empty-object default. Existing
--       plans read as {} and keep using hidden_columns, so no backfill is needed.
--
-- Safety: additive only. No existing column or row is modified.
--
-- Rollback:
--   ALTER TABLE field_inventory_plans DROP COLUMN IF EXISTS presentation;
-- ============================================================================

ALTER TABLE field_inventory_plans
  ADD COLUMN IF NOT EXISTS presentation jsonb NOT NULL DEFAULT '{}'::jsonb;

DO $presentation_check$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'field_inventory_plans_presentation_object'
  ) THEN
    ALTER TABLE field_inventory_plans
      ADD CONSTRAINT field_inventory_plans_presentation_object
      CHECK (jsonb_typeof(presentation) = 'object');
  END IF;
END
$presentation_check$;
