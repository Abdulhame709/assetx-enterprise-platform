-- AssetX Enterprise Platform — permission catalog alignment (analytics, import, search)
-- Migration ID: 027_permission_catalog_alignment
--
-- Why: three keys used by the sidebar were never seeded, so the Analytics tab,
--      the Import tab and the global Search tab stayed hidden for every standard
--      role. The runtime catalog now also supports per-user extra grants
--      (`user_permissions`), which already existed in 001_init.
--
-- What: idempotently ensures the keys exist for every tenant and links the seven
--       default system roles. Additive only: it never revokes a permission and
--       never touches custom roles. Bumps permission_version so open sessions
--       refresh their JWT permissions.
--
-- Rollback: safe to leave in place. Deleting the added role_permissions rows
--           would hide the three tabs again.

DO $permissions$
DECLARE
  additions jsonb := $catalog$
  {
    "Administrator":      ["analytics.view", "import.view", "search.view"],
    "Asset Manager":      ["analytics.view", "search.view"],
    "Auditor":            ["analytics.view", "search.view"],
    "Department Manager": ["analytics.view", "search.view"],
    "Inventory Team":     ["search.view"],
    "Maintenance":        ["search.view"],
    "Employee":           ["search.view"]
  }
  $catalog$::jsonb;
  permission_rows integer := 0;
  grant_rows integer := 0;
BEGIN
  -- 1) One permission row per (tenant, key) for every added key.
  INSERT INTO permissions (tenant_id, module_name, can_view, is_active)
  SELECT t.id, keys.key, true, true
  FROM tenants t
  CROSS JOIN LATERAL (
    SELECT DISTINCT value AS key
    FROM jsonb_each(additions) AS entry(role_name, role_keys)
    CROSS JOIN LATERAL jsonb_array_elements_text(entry.role_keys) AS value
  ) AS keys
  WHERE NOT EXISTS (
    SELECT 1
    FROM permissions p
    WHERE p.tenant_id = t.id AND p.module_name = keys.key
  );
  GET DIAGNOSTICS permission_rows = ROW_COUNT;

  -- 2) Link each default role to its added keys (idempotent).
  INSERT INTO role_permissions (tenant_id, role_id, permission_id)
  SELECT r.tenant_id, r.id, p.id
  FROM roles r
  JOIN jsonb_each(additions) AS entry(role_name, role_keys)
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

  -- 3) Force clients to refresh their tokens when something changed.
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
