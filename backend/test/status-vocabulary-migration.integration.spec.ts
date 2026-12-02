import { PGlite } from '@electric-sql/pglite';
import * as fs from 'fs';
import * as path from 'path';

const projectFile = (relativePath: string): string =>
  fs.readFileSync(path.resolve(__dirname, '../..', relativePath), 'utf8');

describe('migration 020 — merge legacy English status names', () => {
  it('merges duplicate English rows into Arabic targets and leaves English-only tenants alone', async () => {
    const pg = new PGlite();

    try {
      await pg.exec(`
        DO $$ BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
            CREATE ROLE authenticated NOLOGIN;
          END IF;
        END $$;
      `);
      const migrationsDir = path.resolve(__dirname, '../../db/migrations');
      for (const migration of fs
        .readdirSync(migrationsDir)
        .filter((file) => /^\d+_.*\.sql$/.test(file))
        .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))) {
        await pg.exec(fs.readFileSync(path.join(migrationsDir, migration), 'utf8'));
      }

      const [importedTenant, freshTenant] = (
        await pg.query<{ id: string; tenant_code: string }>(
          `INSERT INTO tenants (tenant_code, name, status)
           VALUES ('imported', 'Imported Tenant', 'active'),
                  ('fresh', 'Fresh Tenant', 'active')
           RETURNING id, tenant_code;`,
        )
      ).rows;

      // Imported tenant: Arabic vocabulary plus English duplicates.
      await pg.query(
        `INSERT INTO statuses (tenant_id, name, color)
         VALUES ($1, 'جيد/ فعال', '#8BC34A'),
                ($1, 'Good', '#27ae60'),
                ($1, 'مستخدم', '#607D8B'),
                ($1, 'Used', '#f39c12'),
                ($1, 'تالف', '#9C27B0'),
                ($1, 'Damaged', '#c0392b');`,
        [importedTenant!.id],
      );
      // Fresh tenant: canonical seed vocabulary only.
      await pg.query(
        `INSERT INTO statuses (tenant_id, name, color)
         VALUES ($1, 'New', '#2ecc71'), ($1, 'Good', '#27ae60');`,
        [freshTenant!.id],
      );

      const statusId = async (tenant: string, name: string): Promise<string> =>
        (
          await pg.query<{ id: string }>(
            `SELECT id FROM statuses WHERE tenant_id = $1 AND name = $2;`,
            [tenant, name],
          )
        ).rows[0]!.id;

      const arabic = await statusId(importedTenant!.id, 'جيد/ فعال');
      const usedArabic = await statusId(importedTenant!.id, 'مستخدم');
      const damagedArabic = await statusId(importedTenant!.id, 'تالف');
      await pg.query(
        `INSERT INTO assets (tenant_id, name, base_asset_code, full_asset_code, status_id)
         VALUES ($1, 'A-Good', 'A-1', 'A-1', $2),
                ($1, 'A-Used', 'A-2', 'A-2', $3),
                ($1, 'A-Damaged', 'A-3', 'A-3', $4);`,
        [
          importedTenant!.id,
          await statusId(importedTenant!.id, 'Good'),
          await statusId(importedTenant!.id, 'Used'),
          await statusId(importedTenant!.id, 'Damaged'),
        ],
      );

      const migration = projectFile('db/migrations/020_merge_legacy_status_names.sql');
      await pg.exec(migration);

      const assets = await pg.query<{ name: string; status: string }>(
        `SELECT a.name, s.name AS status
         FROM assets a JOIN statuses s ON s.id = a.status_id
         WHERE a.tenant_id = $1 ORDER BY a.name;`,
        [importedTenant!.id],
      );
      expect(assets.rows).toEqual([
        { name: 'A-Damaged', status: 'تالف' },
        { name: 'A-Good', status: 'جيد/ فعال' },
        { name: 'A-Used', status: 'مستخدم' },
      ]);

      const remainingEnglish = await pg.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM statuses
         WHERE tenant_id = $1 AND name IN ('Good', 'Used', 'Damaged');`,
        [importedTenant!.id],
      );
      expect(remainingEnglish.rows[0]?.count).toBe('0');

      // The fresh tenant had no Arabic targets, so its rows are untouched.
      const freshStatuses = await pg.query<{ name: string }>(
        `SELECT name FROM statuses WHERE tenant_id = $1 ORDER BY name;`,
        [freshTenant!.id],
      );
      expect(freshStatuses.rows.map((row) => row.name)).toEqual(['Good', 'New']);

      // Idempotent: a second run changes nothing.
      await pg.exec(migration);
      const afterSecondRun = await pg.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM statuses WHERE tenant_id = $1;`,
        [importedTenant!.id],
      );
      expect(afterSecondRun.rows[0]?.count).toBe('3');
      expect(arabic).not.toBe(usedArabic);
      expect(damagedArabic).toBeTruthy();
    } finally {
      await pg.close();
    }
  });
});
