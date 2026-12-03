-- ============================================================================
-- AssetX Enterprise Platform — field inventory plan approval and pick order
-- Migration ID: 026_field_inventory_plan_approval
--
-- Why: a saved field plan is a selection/printing aid today. Field teams need
--      two additions:
--        1. the order in which locations were picked must survive a save, so the
--           printed sheet follows the walking route;
--        2. a plan can be approved into the annual inventory cycle, so several
--           plans for one year land in the same cycle (the schema already
--           enforces one cycle per tenant/year).
--
-- What:
--   1. field_inventory_plan_locations.sort_order — 0-based pick order.
--   2. field_inventory_plans.cycle_id/approved_* — approval link and result.
--   3. The status check accepts 'approved' in addition to the existing values.
--   4. An index for "plans merged into this cycle".
--
-- Safety: additive only. Existing rows keep working; sort_order is backfilled
--         once from the current path order (what users already saw), and the
--         new plan columns are nullable/defaulted.
--
-- Rollback:
--   DROP INDEX IF EXISTS idx_field_inventory_plans_tenant_cycle;
--   ALTER TABLE field_inventory_plans
--     DROP CONSTRAINT IF EXISTS field_inventory_plans_status_check;
--   ALTER TABLE field_inventory_plans
--     ADD CONSTRAINT field_inventory_plans_status_check
--     CHECK (status IN ('draft', 'ready', 'printed'));
--   ALTER TABLE field_inventory_plans
--     DROP COLUMN IF EXISTS approved_assets,
--     DROP COLUMN IF EXISTS approved_by,
--     DROP COLUMN IF EXISTS approved_at,
--     DROP COLUMN IF EXISTS cycle_id;
--   ALTER TABLE field_inventory_plan_locations
--     DROP COLUMN IF EXISTS sort_order;
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Pick order for the selected locations
-- ---------------------------------------------------------------------------
ALTER TABLE field_inventory_plan_locations
  ADD COLUMN IF NOT EXISTS sort_order integer NOT NULL DEFAULT 0;

-- Older rows have no pick order; the path order they were read with becomes the
-- saved order so nothing visually changes for existing plans.
UPDATE field_inventory_plan_locations pl
   SET sort_order = ranked.position
  FROM (
    SELECT pl2.plan_id,
           pl2.location_id,
           (row_number() OVER (PARTITION BY pl2.plan_id ORDER BY l.full_path)) - 1 AS position
      FROM field_inventory_plan_locations pl2
      JOIN locations l
        ON l.id = pl2.location_id AND l.tenant_id = pl2.tenant_id
  ) AS ranked
 WHERE pl.plan_id = ranked.plan_id
   AND pl.location_id = ranked.location_id
   AND pl.sort_order = 0;

-- ---------------------------------------------------------------------------
-- 2. Approval link to the annual inventory cycle
-- ---------------------------------------------------------------------------
ALTER TABLE field_inventory_plans
  ADD COLUMN IF NOT EXISTS cycle_id uuid REFERENCES inventory_cycles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS approved_at timestamptz,
  ADD COLUMN IF NOT EXISTS approved_by uuid REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS approved_assets integer NOT NULL DEFAULT 0;

-- ---------------------------------------------------------------------------
-- 3. Status vocabulary: a plan can now be approved
-- ---------------------------------------------------------------------------
ALTER TABLE field_inventory_plans
  DROP CONSTRAINT IF EXISTS field_inventory_plans_status_check;
ALTER TABLE field_inventory_plans
  ADD CONSTRAINT field_inventory_plans_status_check
  CHECK (status IN ('draft', 'ready', 'printed', 'approved'));

-- ---------------------------------------------------------------------------
-- 4. "Plans merged into this cycle" lookups
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_field_inventory_plans_tenant_cycle
  ON field_inventory_plans (tenant_id, cycle_id);

-- ============================================================================
-- End of migration 026_field_inventory_plan_approval
-- ============================================================================
