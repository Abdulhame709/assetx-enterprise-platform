-- AssetX Enterprise Platform — location-centric field inventory workflow
-- Migration ID: 021_inventory_location_workflow
--
-- Why: the field workflow starts from a work location, but a cycle did not
--      remember the scope it was created with, inventory records had no
--      location-first index, and a transfer proposal created from a count could
--      not be traced back to the cycle/record that produced it.
--
-- What:
--   1. Persist the cycle scope location/category and the include-descendants flag.
--   2. Add location-first indexes for the per-location worklist query.
--   3. Link an asset movement to the inventory cycle/record that proposed it, and
--      enforce at most one movement per inventory record (idempotent proposals).
--
-- Safety: additive only. Existing cycles get scope_all = true, which matches the
--         historical behaviour (a cycle snapshotted every active asset).
--
-- Rollback:
--   DROP INDEX IF EXISTS idx_movements_inventory_record_unique;
--   DROP INDEX IF EXISTS idx_movements_inventory_cycle;
--   ALTER TABLE asset_movements DROP COLUMN IF EXISTS inventory_record_id;
--   ALTER TABLE asset_movements DROP COLUMN IF EXISTS inventory_cycle_id;
--   DROP INDEX IF EXISTS idx_inventory_records_cycle_actual_location;
--   DROP INDEX IF EXISTS idx_inventory_records_cycle_location;
--   ALTER TABLE inventory_cycles
--     DROP COLUMN IF EXISTS scope_all,
--     DROP COLUMN IF EXISTS include_descendants,
--     DROP COLUMN IF EXISTS scope_category_id,
--     DROP COLUMN IF EXISTS scope_location_id;
--   (movement rows keep their data; only the linkage columns are removed.)

-- ---------------------------------------------------------------------------
-- 1. Cycle scope persistence (BR-INV-001)
-- ---------------------------------------------------------------------------
ALTER TABLE inventory_cycles
  ADD COLUMN IF NOT EXISTS scope_location_id uuid REFERENCES locations(id),
  ADD COLUMN IF NOT EXISTS scope_category_id uuid REFERENCES asset_categories(id),
  ADD COLUMN IF NOT EXISTS include_descendants boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS scope_all boolean NOT NULL DEFAULT true;

-- ---------------------------------------------------------------------------
-- 2. Location-first worklist indexes
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_inventory_records_cycle_location
  ON inventory_records (tenant_id, cycle_id, expected_location_id);
CREATE INDEX IF NOT EXISTS idx_inventory_records_cycle_actual_location
  ON inventory_records (tenant_id, cycle_id, actual_location_id);

-- ---------------------------------------------------------------------------
-- 3. Inventory-linked transfer proposals
-- ---------------------------------------------------------------------------
ALTER TABLE asset_movements
  ADD COLUMN IF NOT EXISTS inventory_cycle_id uuid REFERENCES inventory_cycles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS inventory_record_id uuid REFERENCES inventory_records(id) ON DELETE SET NULL;

-- One proposal per inventory record: retries and offline replays are idempotent.
CREATE UNIQUE INDEX IF NOT EXISTS idx_movements_inventory_record_unique
  ON asset_movements (tenant_id, inventory_record_id)
  WHERE inventory_record_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_movements_inventory_cycle
  ON asset_movements (tenant_id, inventory_cycle_id);

-- ============================================================================
-- End of migration 021_inventory_location_workflow
-- ============================================================================
