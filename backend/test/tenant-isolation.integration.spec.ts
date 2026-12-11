import { createHarness, Harness } from './support/db.harness';

describe('Tenant isolation — integration', () => {
  let h: Harness;

  beforeAll(async () => {
    h = await createHarness();
    await h.auth.register({ tenantId: h.tenantA, username: 'tenant_a_user', password: 'StrongPass123' });
    await h.auth.register({ tenantId: h.tenantB, username: 'tenant_b_user', password: 'StrongPass123' });
  });

  it('RLS hides tenant B users while tenant A context is active', async () => {
    await h.db.setTenant(h.tenantA);
    const rows = await h.db.query<{ username: string; tenant_id: string }>(
      `SELECT username, tenant_id FROM users WHERE username IN ($1, $2)`,
      ['tenant_a_user', 'tenant_b_user'],
    );

    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0]).toEqual({ username: 'tenant_a_user', tenant_id: h.tenantA });
  });

  it('RLS hides tenant A users while tenant B context is active', async () => {
    await h.db.setTenant(h.tenantB);
    const rows = await h.db.query<{ username: string; tenant_id: string }>(
      `SELECT username, tenant_id FROM users WHERE username IN ($1, $2)`,
      ['tenant_a_user', 'tenant_b_user'],
    );

    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0]).toEqual({ username: 'tenant_b_user', tenant_id: h.tenantB });
  });

  it('refresh session remains bound to its signed tenant and user', async () => {
    const login = await h.auth.login({ username: 'tenant_a_user', password: 'StrongPass123' });
    const payload = h.tokens.decode(login.accessToken)!;

    await h.db.setTenant(h.tenantB);
    const rows = await h.db.query<{ tenant_id: string; user_id: string }>(
      `SELECT tenant_id, user_id FROM auth_sessions WHERE id = $1`,
      [payload.session_id],
    );

    expect(rows.rows[0]).toEqual({ tenant_id: h.tenantA, user_id: login.user.id });
    expect(rows.rows[0].tenant_id).not.toBe(h.tenantB);
  });

  it('the computed inventory view enforces RLS (no cross-tenant rows)', async () => {
    // Regression for F-1: v_inventory_result must run with the caller's
    // privileges (security_invoker). Otherwise the view owner bypasses RLS and
    // leaks inventory records across tenants.
    async function seedCycle(
      tenantId: string,
      ref: { status: string; location: string },
      suffix: string,
      year: number,
    ): Promise<string> {
      await h.db.setTenant(tenantId);
      const asset = await h.db.query<{ id: string }>(
        `INSERT INTO assets (tenant_id, name, base_asset_code, full_asset_code, quantity, status_id, location_id, is_active)
         VALUES ($1, $2, $3, $3, 1, $4, $5, true) RETURNING id`,
        [tenantId, `Asset ${suffix}`, `RLS-${suffix}`, ref.status, ref.location],
      );
      const cycle = await h.db.query<{ id: string }>(
        `INSERT INTO inventory_cycles (tenant_id, year, status) VALUES ($1, $2, 'new') RETURNING id`,
        [tenantId, year],
      );
      await h.db.query(
        `INSERT INTO inventory_records (tenant_id, cycle_id, asset_id, expected_quantity, actual_quantity)
         VALUES ($1, $2, $3, 1, 1)`,
        [tenantId, cycle.rows[0].id, asset.rows[0].id],
      );
      return cycle.rows[0].id;
    }

    const cycleA = await seedCycle(h.tenantA, h.refA, 'A', 3001);
    const cycleB = await seedCycle(h.tenantB, h.refB, 'B', 3002);

    await h.db.setTenant(h.tenantA);
    const own = await h.db.query(`SELECT id FROM v_inventory_result WHERE cycle_id = $1`, [cycleA]);
    const foreign = await h.db.query(`SELECT id FROM v_inventory_result WHERE cycle_id = $1`, [cycleB]);

    expect(own.rows.length).toBeGreaterThanOrEqual(1);
    expect(foreign.rows).toHaveLength(0);
  });
});
