/**
 * Database bootstrap for local/dev runtime.
 * Applies the verified migration + a demo tenant to a given PGlite instance so
 * the running backend is connected to a real, migrated PostgreSQL schema.
 * Production (Supabase) applies migrations via Prisma/psql; this is the local path.
 */
import { PGlite } from '@electric-sql/pglite';
import { PGliteDatabase } from '../infrastructure/database/pglite.database';
import { seedPermissions } from './permission-seed';
import { seedNotificationTemplates } from './notification-seed';
import { seedDemoData } from './demo-data';
import * as fs from 'fs';
import * as path from 'path';

/** Apply migration + demo tenant to the provided PGlite instance. */
export async function initLocalDatabase(pg: PGlite): Promise<void> {
  const db = new PGliteDatabase(pg);
  const migrationsDir = path.resolve(__dirname, '../../../db/migrations');
  const migration001 = fs.readFileSync(path.join(migrationsDir, '001_init.sql'), 'utf8');
  await db.exec(migration001);
  const migration002 = fs.readFileSync(path.join(migrationsDir, '002_movement_lifecycle.sql'), 'utf8');
  await db.exec(migration002);
  const migration003 = fs.readFileSync(path.join(migrationsDir, '003_saved_searches.sql'), 'utf8');
  await db.exec(migration003);
  const migration004 = fs.readFileSync(path.join(migrationsDir, '004_password_reset_tokens.sql'), 'utf8');
  await db.exec(migration004);

  // Create a demo tenant (deterministic UUID for local tooling) so auth endpoints
  // have a known tenant to bind to.
  const DEMO_TENANT_ID = '00000000-0000-4000-8000-000000000001';
  await db.exec(
    `INSERT INTO tenants (id, tenant_code, name, status) VALUES
       ('${DEMO_TENANT_ID}', 'demo', 'AssetX Demo', 'active')
     ON CONFLICT (tenant_code) DO NOTHING;`,
  );
  const { rows } = await db.query<{ id: string }>(
    `SELECT id FROM tenants WHERE tenant_code = 'demo' LIMIT 1`,
  );
  const tenantId = rows[0].id;
  // Create the non-owner 'authenticated' role (production-like RLS semantics).
  await db.exec(`
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        CREATE ROLE authenticated NOLOGIN;
      END IF;
    END $$;
  `);
  const migration005 = fs.readFileSync(path.join(migrationsDir, '005_authenticate_user_function.sql'), 'utf8');
  await db.exec(migration005);
  const migration006 = fs.readFileSync(path.join(migrationsDir, '006_auth_sessions.sql'), 'utf8');
  await db.exec(migration006);
  const migration007 = fs.readFileSync(path.join(migrationsDir, '007_runtime_grants.sql'), 'utf8');
  await db.exec(migration007);
  const migration008 = fs.readFileSync(path.join(migrationsDir, '008_maintenance_orders_workflow.sql'), 'utf8');
  await db.exec(migration008);
  const migration009 = fs.readFileSync(path.join(migrationsDir, '009_inventory_missing_movement.sql'), 'utf8');
  await db.exec(migration009);
  const migration010 = fs.readFileSync(path.join(migrationsDir, '010_report_templates.sql'), 'utf8');
  await db.exec(migration010);
  const migration011 = fs.readFileSync(path.join(migrationsDir, '011_hierarchy_integrity.sql'), 'utf8');
  await db.exec(migration011);
  const migration012 = fs.readFileSync(path.join(migrationsDir, '012_location_types_catalog.sql'), 'utf8');
  await db.exec(migration012);
  const migration013 = fs.readFileSync(path.join(migrationsDir, '013_sync_mutations.sql'), 'utf8');
  await db.exec(migration013);
  const migration014 = fs.readFileSync(path.join(migrationsDir, '014_audit_login_index.sql'), 'utf8');
  await db.exec(migration014);
  const migration015 = fs.readFileSync(path.join(migrationsDir, '015_sync_mutations_cascade.sql'), 'utf8');
  await db.exec(migration015);
  const migration016 = fs.readFileSync(path.join(migrationsDir, '016_asset_legacy_code.sql'), 'utf8');
  await db.exec(migration016);
  for (const file of [
    '018_report_template_resources.sql',
    '019_align_permission_catalog.sql',
    '020_merge_legacy_status_names.sql',
    '021_inventory_location_workflow.sql',
    '022_wpf_missing_fields.sql',
    '023_field_inventory_plans.sql',
    '024_inventory_team_field_permissions.sql',
    '025_field_inventory_plan_presentation.sql',
    '026_field_inventory_plan_approval.sql',
    '027_permission_catalog_alignment.sql',
    '028_inventory_cycle_added_assets.sql',
    '029_inventory_result_security_invoker.sql',
    '030_translate_default_notification_templates.sql',
  ]) {
    await db.exec(fs.readFileSync(path.join(migrationsDir, file), 'utf8'));
  }
  await db.exec(`
    GRANT SELECT, INSERT, UPDATE, DELETE ON
      tenants, organizations, employees, users, roles, permissions, role_permissions,
      user_roles, user_permissions, password_reset_tokens, asset_categories, asset_models, statuses,
      locations, assets, asset_movements, maintenance_orders, inventory_cycles,
      inventory_team, inventory_records, audit_events, notification_templates,
      notifications, settings, report_templates, location_types TO authenticated;
    GRANT SELECT, INSERT ON sync_mutations TO authenticated;
    GRANT EXECUTE ON FUNCTION authenticate_user(text) TO authenticated;
    GRANT SELECT, INSERT, UPDATE, DELETE ON auth_sessions TO authenticated;
    GRANT USAGE ON SCHEMA public TO authenticated;
  `);
  // Seed roles + reference data for the demo tenant
  await db.setTenant(tenantId);
  await db.exec(
    `INSERT INTO roles (tenant_id, name, role_type) VALUES
       ('${tenantId}','Administrator','admin'),
       ('${tenantId}','Asset Manager','manager'),
       ('${tenantId}','Employee','employee')
     ON CONFLICT (tenant_id, name) DO NOTHING;
     INSERT INTO statuses (tenant_id, name, color) VALUES
       ('${tenantId}','Good','#27ae60'),
       ('${tenantId}','Maintenance','#e67e22')
     ON CONFLICT (tenant_id, name) DO NOTHING;
     INSERT INTO asset_categories (tenant_id, name) VALUES ('${tenantId}','IT');
     INSERT INTO locations (tenant_id, name, path, full_path, level_number)
       VALUES ('${tenantId}','HQ','hq','HQ',0);`,
  );

  // Bootstrap Administrator user (hashed with bcrypt cost 12) for the demo tenant.
  const adminHash = await hashForLocalDev('AdminPass123');
  await db.exec(
    `INSERT INTO users (tenant_id, username, email, password_hash, is_active)
       VALUES ('${tenantId}','admin','admin@assetx.io','${adminHash}',true)
     ON CONFLICT (username) DO NOTHING;
     INSERT INTO user_roles (tenant_id, user_id, role_id)
       SELECT '${tenantId}', u.id, r.id FROM users u, roles r
       WHERE u.username='admin' AND r.name='Administrator' AND r.tenant_id='${tenantId}'
     ON CONFLICT DO NOTHING;`,
  );

  // Seed the permission catalog (flat keys → roles) for the demo tenant.
  await seedPermissions(db, tenantId);
  // Seed notification templates for the demo tenant.
  await seedNotificationTemplates(db, tenantId);

  // Demo dataset for QA/product preview (RC1 stabilization — D3).
  // Opt-in via ASSETX_SEED_DEMO=1 so tests and plain boots stay minimal.
  if (process.env.ASSETX_SEED_DEMO === '1') {
    await seedDemoData(db, tenantId);
  }

  await db.exec(`SET ROLE postgres;`); // reset to owner for app-level setup
}

/** Local dev-only: bcrypt hash for the bootstrap admin. (bcryptjs, cost 12) */
function hashForLocalDev(plain: string): Promise<string> {
  const bcrypt = require('bcryptjs');
  return bcrypt.hash(plain, 12);
}

/** Convenience: create a fresh initialized PGlite (used by tooling/tests). */
export async function createInitializedDatabase(): Promise<PGliteDatabase> {
  const pg = new PGlite();
  await initLocalDatabase(pg);
  return new PGliteDatabase(pg);
}
