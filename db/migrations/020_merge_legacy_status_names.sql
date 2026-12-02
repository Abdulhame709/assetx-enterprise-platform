-- AssetX Enterprise Platform — merge legacy English status rows into Arabic ones
-- Migration ID: 020_merge_legacy_status_names
--
-- Why: tenants imported from WPF already carry Arabic status names, while the SQL
--      seed / earlier data created English duplicates (Good, Used, Damaged, ...).
--      Assets ended up split across both vocabularies, which makes status filters
--      and reports inconsistent.
--
-- What: for every tenant, when BOTH the English source and the Arabic target exist,
--       move assets and maintenance orders to the Arabic row and delete the English
--       duplicate. When the Arabic target does not exist, nothing is changed — fresh
--       tenants keep the canonical seed names and the UI translates them.
--
-- Rollback: re-create the English statuses and reassign assets if needed; the merge
--           is data normalisation, not a schema change.

DO $statuses$
DECLARE
  pair record;
  source_status uuid;
  target_status uuid;
BEGIN
  FOR pair IN
    SELECT * FROM (VALUES
      ('New',               'جديد'),
      ('Good',              'جيد/ فعال'),
      ('Used',              'مستخدم'),
      ('Needs Maintenance', 'يحتاج صيانة'),
      ('Under Maintenance', 'تحت الصيانة'),
      ('Damaged',           'تالف'),
      ('Missing',           'مفقود')
    ) AS mapping(source_name, target_name)
  LOOP
    FOR source_status, target_status IN
      SELECT src.id, dst.id
      FROM statuses src
      JOIN statuses dst
        ON dst.tenant_id = src.tenant_id
       AND dst.name = pair.target_name
      WHERE src.name = pair.source_name
    LOOP
      UPDATE assets
      SET status_id = target_status, updated_at = now()
      WHERE tenant_id = (SELECT tenant_id FROM statuses WHERE id = source_status)
        AND status_id = source_status;

      UPDATE maintenance_orders
      SET status_id = target_status, updated_at = now()
      WHERE tenant_id = (SELECT tenant_id FROM statuses WHERE id = source_status)
        AND status_id = source_status;

      UPDATE maintenance_orders SET previous_status_id = target_status
      WHERE previous_status_id = source_status;

      UPDATE asset_movements SET from_status_id = target_status
      WHERE from_status_id = source_status;
      UPDATE asset_movements SET to_status_id = target_status
      WHERE to_status_id = source_status;

      UPDATE inventory_records SET expected_status_id = target_status
      WHERE expected_status_id = source_status;
      UPDATE inventory_records SET actual_status_id = target_status
      WHERE actual_status_id = source_status;

      DELETE FROM statuses WHERE id = source_status;
    END LOOP;
  END LOOP;
END
$statuses$;
