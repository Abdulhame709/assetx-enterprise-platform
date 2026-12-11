/**
 * Permission catalog seed — defines the flat permission keys per role.
 * Represented in the existing `permissions` table (module_name = permission key,
 * can_view = active marker) + `role_permissions` links.
 * Reference: Phase 9 permission catalog · Security Architecture (DOC-13) · AAB §13.5
 * No new tables.
 */
import { DatabasePort } from '../core/ports/database.port';

/** Flat permission keys per role (single source of truth — Phase 9.5 Task 2). */
export const PERMISSION_CATALOG: Record<string, string[]> = {
  Administrator: [
    'asset.view', 'asset.create', 'asset.update', 'asset.delete', 'asset.transfer',
    'movement.view', 'movement.create', 'movement.approve', 'movement.reject',
    'inventory.view', 'inventory.create', 'inventory.execute', 'inventory.verify', 'inventory.close',
    'dashboard.view',
    'export.assets', 'export.movements', 'export.inventory', 'export.audit', 'export.dashboard',
    'report.view', 'report.create', 'report.delete', 'report.export', 'ai.use', 'audit.export', // deprecated aliases (kept for backward-compat)
    'analytics.view', 'import.view',
    'audit.view', 'compliance.view',
    'notification.view', 'notification.manage',
    'maintenance.view', 'maintenance.create', 'maintenance.manage',
    'search.view', 'search.save',
    // Master Data
    'location.view', 'location.create', 'location.update', 'location.delete',
    'location_type.view', 'location_type.create', 'location_type.update', 'location_type.delete',
    'settings.view', 'settings.update',
    'category.view', 'category.create', 'category.update', 'category.delete',
    'model.view', 'model.create', 'model.update', 'model.delete',
    'employee.view', 'employee.create', 'employee.update', 'employee.delete',
    'status.view', 'status.create', 'status.update', 'status.delete',
    // User & role administration (kept in step with db/seed/002_permissions.sql)
    'admin.user', 'admin.role',
  ],
  'Asset Manager': [
    'asset.view', 'asset.create', 'asset.update', 'asset.delete', 'asset.transfer',
    'movement.view', 'movement.create', 'movement.approve', 'movement.reject',
    'inventory.view', 'inventory.create', 'inventory.execute', 'inventory.close', 'dashboard.view',
    'export.assets', 'export.movements', 'export.inventory', 'export.dashboard',
    'report.view', 'report.create', 'report.delete', 'ai.use', 'analytics.view',
    'notification.view', 'search.view', 'search.save',
    'maintenance.view', 'maintenance.create', 'maintenance.manage',
    // Master Data
    'location.view', 'location.create', 'location.update', 'location.delete',
    'location_type.view', 'location_type.create', 'location_type.update', 'location_type.delete',
    'settings.view', 'settings.update',
    'category.view', 'category.create', 'category.update', 'category.delete',
    'model.view', 'model.create', 'model.update', 'model.delete',
    'employee.view', 'employee.create', 'employee.update', 'employee.delete',
    'status.view', 'status.create', 'status.update', 'status.delete',
  ],
  Auditor: [
    'asset.view', 'movement.view', 'inventory.view', 'inventory.verify',
    'dashboard.view',
    'export.assets', 'export.movements', 'export.inventory', 'export.audit', 'export.dashboard',
    'report.view', 'report.export', 'ai.use', 'audit.export', // deprecated aliases (kept for backward-compat)
    'analytics.view',
    'audit.view', 'compliance.view',
    'notification.view', 'search.view', 'search.save',
    // Master Data (read only)
    'location.view', 'location_type.view', 'category.view', 'model.view', 'employee.view', 'status.view',
  ],
  'Department Manager': [
    'asset.view', 'movement.view', 'inventory.view', 'dashboard.view',
    'report.view', 'ai.use', 'analytics.view',
    'notification.view', 'search.view', 'search.save',
    'location.view', 'location_type.view', 'category.view', 'model.view', 'employee.view', 'status.view',
  ],
  'Inventory Team': ['inventory.view', 'inventory.create', 'inventory.execute', 'asset.view', 'location.view', 'location_type.view', 'status.view', 'notification.view', 'search.view', 'report.view', 'export.inventory', 'ai.use'],
  Maintenance: ['asset.view', 'movement.view', 'location.view', 'location_type.view', 'status.view', 'notification.view', 'search.view', 'maintenance.view', 'maintenance.create', 'maintenance.manage'],
  Employee: ['asset.view', 'location.view', 'location_type.view', 'status.view', 'notification.view', 'search.view'],
};

/** Idempotently seed permission rows + role_permissions for a tenant. */
export async function seedPermissions(db: DatabasePort, tenantId: string): Promise<void> {
  // Insert each permission key once per tenant (module_name = key, can_view = active)
  for (const keys of Object.values(PERMISSION_CATALOG)) {
    for (const key of keys) {
      await db.query(
        `INSERT INTO permissions (tenant_id, module_name, can_view, is_active)
         SELECT $1, $2, true, true
         WHERE NOT EXISTS (
           SELECT 1 FROM permissions WHERE tenant_id = $1 AND module_name = $2
         )`,
        [tenantId, key],
      );
    }
  }

  // Map each role to its permission rows
  for (const [roleName, keys] of Object.entries(PERMISSION_CATALOG)) {
    // role must exist (seeded before this)
    const role = await db.query<{ id: string }>(
      `SELECT id FROM roles WHERE tenant_id = $1 AND name = $2 LIMIT 1`,
      [tenantId, roleName],
    );
    if (!role.rows[0]) continue;
    const roleId = role.rows[0].id;
    for (const key of keys) {
      await db.query(
        `INSERT INTO role_permissions (tenant_id, role_id, permission_id)
         SELECT $1, $2, p.id FROM permissions p
         WHERE p.tenant_id = $1 AND p.module_name = $3
         ON CONFLICT (role_id, permission_id) DO NOTHING`,
        [tenantId, roleId, key],
      );
    }
  }
}
