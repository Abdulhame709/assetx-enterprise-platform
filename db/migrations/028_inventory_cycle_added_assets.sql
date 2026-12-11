-- AssetX Enterprise Platform — assets added during an inventory cycle
-- Migration ID: 028_inventory_cycle_added_assets
--
-- Why: the desktop count station can discover an asset that is not part of the
--      cycle snapshot (a newly created asset, or an active asset outside the
--      cycle scope). Such an asset must be linked to the cycle and counted
--      without pretending it was part of the original expected snapshot.
--
-- What:
--   1. Mark each record that was linked after the snapshot was created.
--   2. Add a partial index for the "added during this cycle" worklist/filter.
--
-- Safety: additive only. Existing records default to false, which preserves the
--         historical meaning (the record came from the snapshot).
--
-- Rollback:
--   DROP INDEX IF EXISTS idx_inventory_records_cycle_added;
--   ALTER TABLE inventory_records DROP COLUMN IF EXISTS added_during_cycle;

ALTER TABLE inventory_records
  ADD COLUMN IF NOT EXISTS added_during_cycle boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN inventory_records.added_during_cycle IS
  'True when the asset was linked to the cycle after the snapshot (for example, a new asset found on site).';

CREATE INDEX IF NOT EXISTS idx_inventory_records_cycle_added
  ON inventory_records (tenant_id, cycle_id, added_during_cycle)
  WHERE added_during_cycle;

-- ============================================================================
-- End of migration 028_inventory_cycle_added_assets
-- ============================================================================
