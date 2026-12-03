import { PGlite } from '@electric-sql/pglite';
import * as fs from 'fs';
import * as path from 'path';
import { PERMISSION_CATALOG } from '../src/bootstrap/permission-seed';

const projectFile = (relativePath: string): string =>
  fs.readFileSync(path.resolve(__dirname, '../..', relativePath), 'utf8');

describe('migration 019 — permission catalog alignment', () => {
  it('backfills missing permissions for default roles without touching custom roles', async () => {
    const pg = new PGlite();

    try {
      await pg.exec(`
        DO $$ BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
            CREATE ROLE authenticated NOLOGIN;
          END IF;
        END $$;
      `);
      await pg.exec(projectFile('db/migrations/001_init.sql'));

      const tenantId = (
        await pg.query<{ id: string }>(
          `INSERT INTO tenants (tenant_code, name, status)
           VALUES ('catalog_test', 'Catalog Test', 'active')
           RETURNING id;`,
        )
      ).rows[0]!.id;

      await pg.query(
        `INSERT INTO roles (tenant_id, name, role_type)
         VALUES ($1, 'Administrator', 'admin'), ($1, 'Custom Auditor', 'auditor');`,
        [tenantId],
      );

      // Simulate the drifted state: Administrator has only the read/report export keys.
      const driftedKeys = ['report.view', 'report.export', 'asset.view'];
      for (const key of driftedKeys) {
        const permissionId = (
          await pg.query<{ id: string }>(
            `INSERT INTO permissions (tenant_id, module_name, can_view, is_active)
             VALUES ($1, $2, true, true)
             RETURNING id;`,
            [tenantId, key],
          )
        ).rows[0]!.id;
        await pg.query(
          `INSERT INTO role_permissions (tenant_id, role_id, permission_id)
           SELECT $1, r.id, $2 FROM roles r
           WHERE r.tenant_id = $1 AND r.name = 'Administrator';`,
          [tenantId, permissionId],
        );
        if (key === 'report.view') {
          await pg.query(
            `INSERT INTO role_permissions (tenant_id, role_id, permission_id)
             SELECT $1, r.id, $2 FROM roles r
             WHERE r.tenant_id = $1 AND r.name = 'Custom Auditor';`,
            [tenantId, permissionId],
          );
        }
      }

      const migration = projectFile('db/migrations/019_align_permission_catalog.sql');
      await pg.exec(migration);
      await pg.exec(projectFile('db/migrations/027_permission_catalog_alignment.sql'));

      const versionAfterFirstRun = await pg.query<{ setting_value: string }>(
        `SELECT setting_value FROM settings WHERE tenant_id = $1 AND setting_key = 'permission_version';`,
        [tenantId],
      );
      expect(versionAfterFirstRun.rows[0]?.setting_value).toBe('2');

      const granted = await pg.query<{ role_name: string; permission: string }>(
        `SELECT r.name AS role_name, p.module_name AS permission
         FROM role_permissions rp
         JOIN roles r ON r.id = rp.role_id
         JOIN permissions p ON p.id = rp.permission_id
         WHERE r.tenant_id = $1;`,
        [tenantId],
      );

      const adminKeys = new Set(
        granted.rows.filter((row) => row.role_name === 'Administrator').map((row) => row.permission),
      );
      for (const key of PERMISSION_CATALOG.Administrator) {
        expect({ key, granted: adminKeys.has(key) }).toEqual({ key, granted: true });
      }
      expect(adminKeys.has('report.create')).toBe(true);
      expect(adminKeys.has('report.delete')).toBe(true);
      expect(adminKeys.has('ai.use')).toBe(true);

      // Custom roles are never modified by the alignment migration.
      const customKeys = granted.rows
        .filter((row) => row.role_name === 'Custom Auditor')
        .map((row) => row.permission);
      expect(customKeys.sort()).toEqual(['report.view']);

      // Idempotent: a second run adds nothing.
      const countBefore = await pg.query<{ count: string }>(
        'SELECT count(*)::text AS count FROM role_permissions WHERE tenant_id = $1;',
        [tenantId],
      );
      await pg.exec(migration);
      await pg.exec(projectFile('db/migrations/027_permission_catalog_alignment.sql'));
      const countAfter = await pg.query<{ count: string }>(
        'SELECT count(*)::text AS count FROM role_permissions WHERE tenant_id = $1;',
        [tenantId],
      );
      expect(countAfter.rows[0]?.count).toBe(countBefore.rows[0]?.count);

      const versionAfterSecondRun = await pg.query<{ setting_value: string }>(
        `SELECT setting_value FROM settings WHERE tenant_id = $1 AND setting_key = 'permission_version';`,
        [tenantId],
      );
      expect(versionAfterSecondRun.rows[0]?.setting_value).toBe('2');

      // No duplicate permission rows per (tenant, key).
      const duplicates = await pg.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM (
           SELECT tenant_id, module_name
           FROM permissions
           WHERE tenant_id = $1
           GROUP BY tenant_id, module_name
           HAVING count(*) > 1
         ) duplicates;`,
        [tenantId],
      );
      expect(duplicates.rows[0]?.count).toBe('0');
    } finally {
      await pg.close();
    }
  });
});

describe('migration 027 — analytics, import and search permissions', () => {
  it('adds the missing keys and grants them to the default roles only', async () => {
    const pg = new PGlite();

    try {
      await pg.exec(`
        DO $$ BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
            CREATE ROLE authenticated NOLOGIN;
          END IF;
        END $$;
      `);
      await pg.exec(projectFile('db/migrations/001_init.sql'));

      const tenantId = (
        await pg.query<{ id: string }>(
          `INSERT INTO tenants (tenant_code, name, status)
           VALUES ('perm027', 'Permission 027', 'active')
           RETURNING id;`,
        )
      ).rows[0]!.id;

      await pg.query(
        `INSERT INTO roles (tenant_id, name, role_type)
         VALUES ($1, 'Administrator', 'admin'), ($1, 'Inventory Team', 'field'), ($1, 'Custom Auditor', 'auditor');`,
        [tenantId],
      );

      await pg.exec(projectFile('db/migrations/019_align_permission_catalog.sql'));
      const migration = projectFile('db/migrations/027_permission_catalog_alignment.sql');
      await pg.exec(migration);

      const granted = await pg.query<{ role_name: string; permission: string }>(
        `SELECT r.name AS role_name, p.module_name AS permission
         FROM role_permissions rp
         JOIN roles r ON r.id = rp.role_id
         JOIN permissions p ON p.id = rp.permission_id
         WHERE r.tenant_id = $1;`,
        [tenantId],
      );

      const admin = new Set(granted.rows.filter((row) => row.role_name === 'Administrator').map((row) => row.permission));
      expect(admin.has('analytics.view')).toBe(true);
      expect(admin.has('import.view')).toBe(true);
      expect(admin.has('search.view')).toBe(true);

      const inventory = new Set(granted.rows.filter((row) => row.role_name === 'Inventory Team').map((row) => row.permission));
      expect(inventory.has('search.view')).toBe(true);
      expect(inventory.has('analytics.view')).toBe(false);
      expect(inventory.has('import.view')).toBe(false);

      const custom = granted.rows.filter((row) => row.role_name === 'Custom Auditor');
      expect(custom).toEqual([]);

      const countBefore = await pg.query<{ count: string }>(
        'SELECT count(*)::text AS count FROM role_permissions WHERE tenant_id = $1;',
        [tenantId],
      );
      await pg.exec(migration);
      const countAfter = await pg.query<{ count: string }>(
        'SELECT count(*)::text AS count FROM role_permissions WHERE tenant_id = $1;',
        [tenantId],
      );
      expect(countAfter.rows[0]?.count).toBe(countBefore.rows[0]?.count);

      const version = await pg.query<{ setting_value: string }>(
        `SELECT setting_value FROM settings WHERE tenant_id = $1 AND setting_key = 'permission_version';`,
        [tenantId],
      );
      expect(Number(version.rows[0]?.setting_value)).toBeGreaterThanOrEqual(1);
    } finally {
      await pg.close();
    }
  });
});
