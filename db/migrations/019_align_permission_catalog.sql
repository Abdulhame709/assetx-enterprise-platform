-- AssetX Enterprise Platform — align stored permissions with the application catalog
-- Migration ID: 019_align_permission_catalog
--
-- Why: the SQL seed (db/seed/002_permissions.sql) and the runtime catalog
--      (backend/src/bootstrap/permission-seed.ts) had drifted. Tenants created from
--      SQL were missing report.create / report.delete / ai.use (and a few read keys),
--      so template saving and AI summaries were hidden even for Administrator.
--
-- What: idempotently ensures every permission key exists for every tenant and links
--       the default system roles to the keys in the catalog. It only ADDS missing
--       grants; it never revokes a permission and never touches custom roles.
--
-- Rollback: safe to leave in place. To undo, delete the added role_permissions rows,
--           but note that the application catalog considers them required.
--
-- Operational note: run as the schema owner (assetx_migrator). The tables use RLS and
--       a non-owner runtime role would see no rows.

DO $permissions$
DECLARE
  catalog jsonb := $catalog$
  {
    "Administrator": [
      "asset.view", "asset.create", "asset.update", "asset.delete", "asset.transfer",
      "movement.view", "movement.create", "movement.approve", "movement.reject",
      "inventory.view", "inventory.create", "inventory.execute", "inventory.verify", "inventory.close",
      "dashboard.view",
      "export.assets", "export.movements", "export.inventory", "export.audit", "export.dashboard",
      "report.view", "report.create", "report.delete", "report.export", "ai.use", "audit.export",
      "audit.view", "compliance.view",
      "notification.view", "notification.manage",
      "maintenance.view", "maintenance.create", "maintenance.manage",
      "search.global", "search.save",
      "location.view", "location.create", "location.update", "location.delete",
      "location_type.view", "location_type.create", "location_type.update", "location_type.delete",
      "settings.view", "settings.update",
      "category.view", "category.create", "category.update", "category.delete",
      "model.view", "model.create", "model.update", "model.delete",
      "employee.view", "employee.create", "employee.update", "employee.delete",
      "status.view", "status.create", "status.update", "status.delete",
      "admin.user", "admin.role"
    ],
    "Asset Manager": [
      "asset.view", "asset.create", "asset.update", "asset.delete", "asset.transfer",
      "movement.view", "movement.create", "movement.approve", "movement.reject",
      "inventory.view", "inventory.create", "inventory.execute", "inventory.close", "dashboard.view",
      "export.assets", "export.movements", "export.inventory", "export.dashboard",
      "report.view", "report.create", "report.delete", "ai.use",
      "notification.view", "search.global", "search.save",
      "maintenance.view", "maintenance.create", "maintenance.manage",
      "location.view", "location.create", "location.update", "location.delete",
      "location_type.view", "location_type.create", "location_type.update", "location_type.delete",
      "settings.view", "settings.update",
      "category.view", "category.create", "category.update", "category.delete",
      "model.view", "model.create", "model.update", "model.delete",
      "employee.view", "employee.create", "employee.update", "employee.delete",
      "status.view", "status.create", "status.update", "status.delete"
    ],
    "Auditor": [
      "asset.view", "movement.view", "inventory.view", "inventory.verify",
      "dashboard.view",
      "export.assets", "export.movements", "export.inventory", "export.audit", "export.dashboard",
      "report.view", "report.export", "ai.use", "audit.export",
      "audit.view", "compliance.view",
      "notification.view", "search.global", "search.save",
      "location.view", "location_type.view", "category.view", "model.view", "employee.view", "status.view"
    ],
    "Department Manager": [
      "asset.view", "movement.view", "inventory.view", "dashboard.view",
      "report.view", "ai.use",
      "notification.view", "search.global", "search.save",
      "location.view", "location_type.view", "category.view", "model.view", "employee.view", "status.view"
    ],
    "Inventory Team": [
      "inventory.view", "inventory.execute", "asset.view", "location.view", "location_type.view",
      "status.view", "notification.view", "report.view", "ai.use"
    ],
    "Maintenance": [
      "asset.view", "movement.view", "location.view", "location_type.view", "status.view",
      "notification.view", "maintenance.view", "maintenance.create", "maintenance.manage"
    ],
    "Employee": [
      "asset.view", "location.view", "location_type.view", "status.view", "notification.view"
    ]
  }
  $catalog$::jsonb;
  permission_rows integer := 0;
  grant_rows integer := 0;
BEGIN
  -- 1) One permission row per (tenant, key) for every key in the catalog.
  INSERT INTO permissions (tenant_id, module_name, can_view, is_active)
  SELECT t.id, keys.key, true, true
  FROM tenants t
  CROSS JOIN LATERAL (
    SELECT DISTINCT value AS key
    FROM jsonb_each(catalog) AS entry(role_name, role_keys)
    CROSS JOIN LATERAL jsonb_array_elements_text(entry.role_keys) AS value
  ) AS keys
  WHERE NOT EXISTS (
    SELECT 1
    FROM permissions p
    WHERE p.tenant_id = t.id AND p.module_name = keys.key
  );
  GET DIAGNOSTICS permission_rows = ROW_COUNT;

  -- 2) Link each default system role to its catalog keys (idempotent, additive only).
  INSERT INTO role_permissions (tenant_id, role_id, permission_id)
  SELECT r.tenant_id, r.id, p.id
  FROM roles r
  JOIN jsonb_each(catalog) AS entry(role_name, role_keys)
    ON entry.role_name = r.name
  CROSS JOIN LATERAL jsonb_array_elements_text(entry.role_keys) AS key_value(key)
  JOIN LATERAL (
    SELECT id
    FROM permissions p
    WHERE p.tenant_id = r.tenant_id AND p.module_name = key_value.key
    ORDER BY p.created_at, p.id
    LIMIT 1
  ) AS p ON true
  ON CONFLICT (role_id, permission_id) DO NOTHING;
  GET DIAGNOSTICS grant_rows = ROW_COUNT;

  -- 3) Invalidate tokens issued before the grants so clients refresh immediately.
  IF permission_rows > 0 OR grant_rows > 0 THEN
    INSERT INTO settings (tenant_id, setting_key, setting_value)
    SELECT t.id, 'permission_version',
           (
             COALESCE(
               (
                 SELECT CASE
                          WHEN s.setting_value ~ '^[0-9]+$' THEN s.setting_value::integer
                          ELSE 0
                        END
                 FROM settings s
                 WHERE s.tenant_id = t.id AND s.setting_key = 'permission_version'
                 LIMIT 1
               ),
               0
             ) + 1
           )::text
    FROM tenants t
    ON CONFLICT (tenant_id, setting_key) DO UPDATE
      SET setting_value = EXCLUDED.setting_value,
          updated_at = now();
  END IF;
END
$permissions$;
