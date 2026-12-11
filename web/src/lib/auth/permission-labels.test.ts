import { describe, expect, it } from 'vitest';
import { groupPermissionKeys, permissionLabel, permissionModuleLabelKey, splitPermissionKey } from './permission-labels';

describe('splitPermissionKey', () => {
  it('splits on the last dot so underscored modules stay whole', () => {
    expect(splitPermissionKey('location_type.update')).toEqual({ module: 'location_type', action: 'update' });
    expect(splitPermissionKey('admin.role')).toEqual({ module: 'admin', action: 'role' });
    expect(splitPermissionKey('nonsense')).toEqual({ module: 'nonsense', action: '' });
  });
});

describe('permissionLabel', () => {
  it('composes module and action keys', () => {
    expect(permissionLabel('asset.create')).toEqual({ moduleKey: 'perm.module.asset', actionKey: 'perm.action.create' });
    expect(permissionLabel('location_type.view')).toEqual({ moduleKey: 'perm.module.locationType', actionKey: 'perm.action.view' });
  });

  it('uses a dedicated label when composition reads badly', () => {
    expect(permissionLabel('export.assets')).toEqual({ special: 'perm.special.exportAssets' });
  });
});

describe('groupPermissionKeys', () => {
  it('groups by module in the matrix order', () => {
    const groups = groupPermissionKeys(['status.view', 'asset.create', 'asset.view', 'export.audit']);
    expect(groups.map((group) => group.module)).toEqual(['asset', 'export', 'status']);
    expect(groups[0].keys).toEqual(['asset.create', 'asset.view']);
  });

  it('keeps every key exactly once', () => {
    const keys = ['asset.view', 'asset.create', 'movement.view', 'unknown.thing'];
    const flat = groupPermissionKeys(keys).flatMap((group) => group.keys);
    expect(flat.sort()).toEqual([...keys].sort());
  });

  it('falls back for unknown modules and actions', () => {
    expect(permissionModuleLabelKey('custom')).toBe('perm.module.other');
    expect(permissionLabel('custom.thing')).toEqual({ moduleKey: 'perm.module.other', actionKey: 'perm.action.other' });
  });
});
