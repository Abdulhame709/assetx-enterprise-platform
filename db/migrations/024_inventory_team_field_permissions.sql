-- ============================================================================
-- AssetX Enterprise Platform — field inventory permissions for the inventory team
-- Migration ID: 024_inventory_team_field_permissions
--
-- Why: the field inventory plan screen is used by the Inventory Team, but that
--      role only had inventory.view. Creating/editing a plan needs
--      inventory.create and printing/exporting needs export.inventory (D7).
--
-- What: grants the two existing permissions to the built-in Inventory Team role
--       for every tenant, then bumps permission_version so signed-in users
--       refresh their token and receive the new grants.
--
-- Safety: additive only. No permission is revoked, no custom role is touched,
--         and no new permission key or role is created.
--
-- Rollback:
--   DELETE FROM role_permissions rp
--   USING roles r, permissions p
--   WHERE rp.role_id = r.id AND rp.permission_id = p.id
--     AND r.name = 'Inventory Team'
--     AND p.module_name IN ('inventory.create', 'export.inventory');
-- ============================================================================

DO $inventory_team$
DECLARE
  affected integer := 0;
BEGIN
  INSERT INTO role_permissions (tenant_id, role_id, permission_id)
  SELECT r.tenant_id, r.id, p.id
  FROM roles r
  JOIN permissions p
    ON p.tenant_id = r.tenant_id
   AND p.module_name IN ('inventory.create', 'export.inventory')
   AND p.is_active = true
  WHERE r.name = 'Inventory Team'
  ON CONFLICT (role_id, permission_id) DO NOTHING;
  GET DIAGNOSTICS affected = ROW_COUNT;

  -- Existing access tokens carry the previous version. Bumping it makes the
  -- auth guard ask them to refresh, so the new grants take effect immediately.
  IF affected > 0 THEN
    INSERT INTO settings (tenant_id, setting_key, setting_value)
    SELECT t.id, 'permission_version', '1'
    FROM tenants t
    WHERE NOT EXISTS (
      SELECT 1 FROM settings s
      WHERE s.tenant_id = t.id AND s.setting_key = 'permission_version'
    );

    UPDATE settings
       SET setting_value = (COALESCE(NULLIF(setting_value, '')::int, 0) + 1)::text,
           updated_at = now()
     WHERE setting_key = 'permission_version';
  END IF;
END
$inventory_team$;
