import { createHarness, Harness } from './support/db.harness';

/**
 * P1-9 — WPF field parity. The migration only adds nullable descriptive columns;
 * this test locks the list so a future schema edit cannot silently drop them.
 */
const EXPECTED: Record<string, string[]> = {
  asset_categories: ['code'],
  statuses: ['code', 'description'],
  employees: ['job_title', 'employee_code'],
  asset_models: ['manufacturer', 'supplier', 'description', 'code'],
  locations: ['responsible_person', 'contact_info', 'description'],
  users: ['full_name', 'department', 'phone'],
};

describe('022_wpf_missing_fields', () => {
  let h: Harness;

  beforeAll(async () => {
    h = await createHarness();
  });

  it('adds every WPF column as nullable with no default', async () => {
    for (const [table, columns] of Object.entries(EXPECTED)) {
      const { rows } = await h.db.query<{ column_name: string; is_nullable: string; column_default: string | null }>(
        `SELECT column_name, is_nullable, column_default
           FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = $1 AND column_name = ANY($2::text[])`,
        [table, columns],
      );
      expect(rows.map((row) => row.column_name).sort()).toEqual([...columns].sort());
      for (const row of rows) {
        expect(row.is_nullable).toBe('YES');
        expect(row.column_default).toBeNull();
      }
    }
  });

  it('keeps existing rows valid after the additive migration', async () => {
    await h.db.setTenant(h.tenantA);
    const { rows } = await h.db.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM asset_categories WHERE tenant_id = $1`, [h.tenantA]);
    expect(Number(rows[0].count)).toBeGreaterThan(0);
  });
});
