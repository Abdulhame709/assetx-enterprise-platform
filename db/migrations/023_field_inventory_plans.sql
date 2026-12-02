-- ============================================================================
-- AssetX Enterprise Platform — field inventory plans
-- Migration ID: 023_field_inventory_plans
--
-- Why: field teams plan a single visit day that covers several locations, then
--      print the existing inventory form for the assets of those locations.
--      The plan is a saved selection only: it never snapshots or changes assets.
--
-- What:
--   1. field_inventory_plans       — one row per planned visit day.
--   2. field_inventory_plan_locations — the selected locations, with the path
--      they had when saved (used to warn when a location was moved).
--
-- Safety: additive only. No existing table, column or row is modified.
--
-- Rollback:
--   DROP TABLE IF EXISTS field_inventory_plan_locations;
--   DROP TABLE IF EXISTS field_inventory_plans;
-- ============================================================================

CREATE TABLE IF NOT EXISTS field_inventory_plans (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             uuid NOT NULL REFERENCES tenants(id),
  title                 text NOT NULL,
  planned_date          date NOT NULL,
  include_sub_locations boolean NOT NULL DEFAULT false,
  hidden_columns        text[] NOT NULL DEFAULT '{}',
  status                text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'ready', 'printed')),
  notes                 text,
  created_by            uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT field_inventory_plans_title_length CHECK (char_length(title) BETWEEN 2 AND 120),
  CONSTRAINT field_inventory_plans_notes_length CHECK (notes IS NULL OR char_length(notes) <= 500),
  CONSTRAINT field_inventory_plans_tenant_id_key UNIQUE (id, tenant_id)
);

CREATE INDEX IF NOT EXISTS idx_field_inventory_plans_tenant_date
  ON field_inventory_plans (tenant_id, planned_date DESC, created_at DESC);

DROP TRIGGER IF EXISTS field_inventory_plans_set_updated_at ON field_inventory_plans;
CREATE TRIGGER field_inventory_plans_set_updated_at
  BEFORE UPDATE ON field_inventory_plans
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE IF NOT EXISTS field_inventory_plan_locations (
  tenant_id     uuid NOT NULL,
  plan_id       uuid NOT NULL,
  location_id   uuid NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
  -- The location path when the plan was saved. A different current path means
  -- the location was moved after planning; the plan is not rewritten silently.
  path_snapshot text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (plan_id, location_id),
  CONSTRAINT field_inventory_plan_locations_plan_fk
    FOREIGN KEY (plan_id, tenant_id)
    REFERENCES field_inventory_plans (id, tenant_id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_field_inventory_plan_locations_tenant_location
  ON field_inventory_plan_locations (tenant_id, location_id);

ALTER TABLE field_inventory_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE field_inventory_plan_locations ENABLE ROW LEVEL SECURITY;

CREATE POLICY field_inventory_plans_select ON field_inventory_plans
  FOR SELECT USING (tenant_id = current_tenant_id());
CREATE POLICY field_inventory_plans_insert ON field_inventory_plans
  FOR INSERT WITH CHECK (tenant_id = current_tenant_id());
CREATE POLICY field_inventory_plans_update ON field_inventory_plans
  FOR UPDATE USING (tenant_id = current_tenant_id())
  WITH CHECK (tenant_id = current_tenant_id());
CREATE POLICY field_inventory_plans_delete ON field_inventory_plans
  FOR DELETE USING (tenant_id = current_tenant_id());

CREATE POLICY field_inventory_plan_locations_select ON field_inventory_plan_locations
  FOR SELECT USING (tenant_id = current_tenant_id());
CREATE POLICY field_inventory_plan_locations_insert ON field_inventory_plan_locations
  FOR INSERT WITH CHECK (tenant_id = current_tenant_id());
CREATE POLICY field_inventory_plan_locations_update ON field_inventory_plan_locations
  FOR UPDATE USING (tenant_id = current_tenant_id())
  WITH CHECK (tenant_id = current_tenant_id());
CREATE POLICY field_inventory_plan_locations_delete ON field_inventory_plan_locations
  FOR DELETE USING (tenant_id = current_tenant_id());

GRANT SELECT, INSERT, UPDATE, DELETE ON field_inventory_plans TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON field_inventory_plan_locations TO authenticated;

-- ============================================================================
-- End of migration 023_field_inventory_plans
-- ============================================================================
