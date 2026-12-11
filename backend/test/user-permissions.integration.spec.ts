/**
 * Integration tests — per-user extra permissions and the role permission matrix.
 * Real PostgreSQL (PGlite) + RLS.
 */
import { createHarness, Harness } from './support/db.harness';
import { UsersService } from '../src/application/users.service';
import { bumpPermissionVersion, getPermissionVersion } from '../src/bootstrap/permission-version';

describe('User extra permissions — integration', () => {
  let h: Harness;
  let targetId: string;
  let otherId: string;

  beforeAll(async () => {
    h = await createHarness();
    const target = await h.auth.register({ tenantId: h.tenantA, username: 'extra_target', password: 'Pass123456' });
    targetId = target.user.id;
    const other = await h.auth.register({ tenantId: h.tenantB, username: 'extra_other', password: 'Pass123456' });
    otherId = other.user.id;

    for (const [tenantId, userId, roleName] of [
      [h.tenantA, targetId, 'Employee'],
      [h.tenantB, otherId, 'Employee'],
    ] as const) {
      await h.db.queryAsTenant(tenantId,
        `INSERT INTO user_roles (tenant_id, user_id, role_id)
         SELECT $1, $2, id FROM roles
         WHERE tenant_id = $1 AND name = $3
         ON CONFLICT DO NOTHING`,
        [tenantId, userId, roleName],
      );
    }
    await h.db.setTenant(h.tenantA);
  });

  it('resolves role permissions plus direct grants', async () => {
    const before = await h.repo.findPermissionKeys(targetId);
    expect(before).toContain('asset.view');
    expect(before).not.toContain('report.export');

    await h.users.replaceTenantUserExtraPermissions(targetId, h.tenantA, ['report.export', 'asset.create']);

    const after = await h.repo.findPermissionKeys(targetId);
    expect(after).toContain('report.export');
    expect(after).toContain('asset.create');
    expect(after).toContain('asset.view');
  });

  it('lists the direct grants with each tenant user', async () => {
    const users = await h.users.listTenantUsers(h.tenantA);
    const target = users.find((user) => user.id === targetId);
    expect(target?.extra_permissions).toEqual(['asset.create', 'report.export']);

    const otherTenant = await h.users.listTenantUsers(h.tenantB);
    expect(otherTenant.find((user) => user.id === otherId)?.extra_permissions).toEqual([]);
    expect(otherTenant.some((user) => user.id === targetId)).toBe(false);
  });

  it('replaces the whole set and can clear it', async () => {
    await h.users.replaceTenantUserExtraPermissions(targetId, h.tenantA, ['inventory.verify']);
    let keys = await h.repo.findPermissionKeys(targetId);
    expect(keys).toContain('inventory.verify');
    expect(keys).not.toContain('report.export');

    const cleared = await h.users.replaceTenantUserExtraPermissions(targetId, h.tenantA, []);
    expect(cleared?.find((user) => user.id === targetId)?.extra_permissions).toEqual([]);
    keys = await h.repo.findPermissionKeys(targetId);
    expect(keys).not.toContain('inventory.verify');
  });

  it('rejects an unknown key without touching the saved grants', async () => {
    await h.users.replaceTenantUserExtraPermissions(targetId, h.tenantA, ['report.export']);
    await expect(
      h.users.replaceTenantUserExtraPermissions(targetId, h.tenantA, ['report.export', 'not.a.permission']),
    ).rejects.toThrow('PERMISSION_NOT_FOUND');

    const keys = await h.repo.findPermissionKeys(targetId);
    expect(keys).toContain('report.export');
  });

  it('returns the grantable catalog and the role matrix', async () => {
    const matrix = await h.users.listTenantPermissionMatrix(h.tenantA);
    expect(matrix.permissions).toContain('analytics.view');
    expect(matrix.permissions).toContain('import.view');
    expect(matrix.permissions).toContain('search.view');

    const admin = matrix.roles.find((role) => role.name === 'Administrator');
    expect(admin?.permissions).toContain('admin.role');
    expect(admin?.permissions).toContain('analytics.view');

    const employee = matrix.roles.find((role) => role.name === 'Employee');
    expect(employee?.permissions).toContain('search.view');
    expect(employee?.permissions).not.toContain('asset.create');
  });

  it('updates a role from the permission matrix and affects its users', async () => {
    const withDb = new UsersService(h.repo, h.auth, h.db);
    const matrix = await withDb.listTenantPermissionMatrix(h.tenantA);
    const employee = matrix.roles.find((role) => role.name === 'Employee');
    expect(employee).toBeDefined();
    const beforeVersion = await getPermissionVersion(h.db, h.tenantA);
    const nextKeys = [...employee!.permissions, 'asset.create'];

    const updated = await withDb.replaceTenantRolePermissions(employee!.id, h.tenantA, nextKeys);
    expect(updated.roles.find((role) => role.id === employee!.id)?.permissions).toContain('asset.create');
    expect(updated.roles.find((role) => role.name === 'Administrator')?.permissions).toContain('admin.role');
    expect(await getPermissionVersion(h.db, h.tenantA)).toBe(beforeVersion + 1);
    expect(await h.repo.findPermissionKeys(targetId)).toContain('asset.create');

    await expect(
      withDb.replaceTenantRolePermissions(employee!.id, h.tenantA, ['not.a.permission']),
    ).rejects.toThrow('PERMISSION_NOT_FOUND');
    expect((await withDb.listTenantPermissionMatrix(h.tenantA)).roles.find((role) => role.id === employee!.id)?.permissions).toContain('asset.create');
  });

  it('bumps the permission version so other sessions refresh', async () => {
    const withDb = new UsersService(h.repo, h.auth, h.db);
    const before = await getPermissionVersion(h.db, h.tenantA);
    await withDb.replaceTenantUserExtraPermissions(targetId, h.tenantA, ['report.export']);
    expect(await getPermissionVersion(h.db, h.tenantA)).toBe(before + 1);

    await bumpPermissionVersion(h.db, h.tenantA);
    expect(await getPermissionVersion(h.db, h.tenantA)).toBe(before + 2);
  });
});
