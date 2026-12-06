'use client';

import { intlLocale } from '@/lib/format';
import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { Check, Edit3, KeyRound, RefreshCw, ShieldCheck, Table2, UserPlus, UserRound, Users, Wand2, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/states';
import { PageHeader } from '@/components/ui/PageHeader';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { Modal } from '@/components/ui/Modal';
import { Field, Input } from '@/components/ui/form';
import { Checkbox } from '@/components/ui/Checkbox';
import { useToast } from '@/components/ui/Toast';
import { humanError } from '@/lib/api/errors';
import { PERMISSIONS } from '@/lib/auth/permissions';
import { useSession } from '@/lib/auth/session-context';
import { useI18n } from '@/lib/i18n';
import {
  AdminPermissionMatrix,
  AdminRole,
  AdminUser,
  createAdminUser,
  listAdminPermissions,
  listAdminRoles,
  listAdminUsers,
  replaceAdminRolePermissions,
  replaceAdminUserPermissions,
  replaceAdminUserRoles,
  setAdminUserPassword,
  updateAdminUserStatus,
} from '@/features/admin/api';
import { groupPermissionKeys, permissionLabel, permissionModuleLabelKey } from '@/lib/auth/permission-labels';

const LETTERS = 'abcdefghijkmnopqrstuvwxyz' + 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const DIGITS = '23456789';

/** Random 14-character password (letters + at least two digits), no look-alike characters. */
function generatePassword(): string {
  const pick = (alphabet: string, count: number) => {
    const bytes = crypto.getRandomValues(new Uint32Array(count));
    return Array.from(bytes, (b) => alphabet[b % alphabet.length]);
  };
  const chars = [...pick(LETTERS + DIGITS, 12), ...pick(DIGITS, 2)];
  const order = crypto.getRandomValues(new Uint32Array(chars.length));
  return chars.map((c, i) => [order[i], c] as const).sort((a, b) => a[0] - b[0]).map(([, c]) => c).join('');
}

export default function AdministrationPage() {
  const { session, can } = useSession();
  const { t, locale, label } = useI18n();
  const { confirm } = useConfirm();
  const toast = useToast();
  const canManageUsers = can(PERMISSIONS.ADMIN_USER);
  const canManageRoles = can(PERMISSIONS.ADMIN_ROLE);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [roles, setRoles] = useState<AdminRole[]>([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [draftRoleIds, setDraftRoleIds] = useState<string[]>([]);
  const [savingRolesFor, setSavingRolesFor] = useState<string | null>(null);
  const [permissionMatrix, setPermissionMatrix] = useState<AdminPermissionMatrix>({ permissions: [], roles: [] });
  const [editingPermissionsFor, setEditingPermissionsFor] = useState<string | null>(null);
  const [draftExtraPermissions, setDraftExtraPermissions] = useState<string[]>([]);
  const [savingPermissionsFor, setSavingPermissionsFor] = useState<string | null>(null);
  const [updatingStatusFor, setUpdatingStatusFor] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [newUsername, setNewUsername] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newFullName, setNewFullName] = useState('');
  const [newDepartment, setNewDepartment] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRoleIds, setNewRoleIds] = useState<string[]>([]);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [matrixSaving, setMatrixSaving] = useState(false);
  const [passwordUser, setPasswordUser] = useState<AdminUser | null>(null);
  const [adminNewPassword, setAdminNewPassword] = useState('');
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!canManageUsers && !canManageRoles) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [nextUsers, nextRoles, nextMatrix] = await Promise.all([
        canManageUsers ? listAdminUsers() : Promise.resolve([]),
        canManageRoles ? listAdminRoles() : Promise.resolve([]),
        canManageRoles ? listAdminPermissions() : Promise.resolve({ permissions: [], roles: [] }),
      ]);
      setUsers(nextUsers);
      setRoles(nextRoles);
      setPermissionMatrix(nextMatrix);
    } catch (err) {
      setError(humanError(err, t('common.genericError'), locale));
    } finally {
      setLoading(false);
    }
  }, [canManageRoles, canManageUsers, locale, t]);

  useEffect(() => { void load(); }, [load]);

  const filteredUsers = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return users;
    return users.filter((user) => user.username.toLowerCase().includes(needle) || (user.email ?? '').toLowerCase().includes(needle) || user.roles.some((role) => `${role.name} ${label(role.name)}`.toLowerCase().includes(needle)));
  }, [query, users]);

  const activeUsers = users.filter((user) => user.is_active).length;
  const formatDate = (value: string | null) => value ? new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: 'medium' }).format(new Date(value)) : '—';

  const beginRoleEdit = (user: AdminUser) => {
    setEditingUserId(user.id);
    setDraftRoleIds(user.roles.map((role) => role.id));
  };

  const toggleDraftRole = (roleId: string) => {
    setDraftRoleIds((current) => current.includes(roleId) ? current.filter((id) => id !== roleId) : [...current, roleId]);
  };

  const saveRoles = async (user: AdminUser) => {
    setSavingRolesFor(user.id);
    try {
      const nextUsers = await replaceAdminUserRoles(user.id, draftRoleIds);
      setUsers(nextUsers);
      setEditingUserId(null);
      toast.success(t('module.adminRolesSaved'), user.username);
    } catch (err) {
      toast.error(t('module.adminRolesSaveFailed'), humanError(err, t('common.genericError'), locale));
    } finally {
      setSavingRolesFor(null);
    }
  };

  /** Permission catalog grouped by module, for the extra-grant editor and the matrix. */
  const permissionGroups = useMemo(
    () => groupPermissionKeys(permissionMatrix.permissions),
    [permissionMatrix.permissions],
  );

  /** Keys this user already has through their roles (read-only in the extra editor). */
  const inheritedPermissions = (user: AdminUser): Set<string> => {
    const roleIds = new Set(user.roles.map((role) => role.id));
    return new Set(
      permissionMatrix.roles
        .filter((role) => roleIds.has(role.id))
        .flatMap((role) => role.permissions),
    );
  };

  const permissionText = (key: string): string => {
    const label = permissionLabel(key);
    if (label.special) return t(label.special);
    return `${t(label.moduleKey ?? 'perm.module.other')} — ${t(label.actionKey ?? 'perm.action.other')}`;
  };

  const beginPermissionEdit = (user: AdminUser) => {
    setEditingUserId(null);
    setEditingPermissionsFor(user.id);
    setDraftExtraPermissions(user.extra_permissions);
  };

  const toggleDraftPermission = (key: string) => {
    setDraftExtraPermissions((current) => current.includes(key) ? current.filter((item) => item !== key) : [...current, key]);
  };

  const savePermissions = async (user: AdminUser) => {
    setSavingPermissionsFor(user.id);
    try {
      const nextUsers = await replaceAdminUserPermissions(user.id, draftExtraPermissions);
      setUsers(nextUsers);
      setEditingPermissionsFor(null);
      toast.success(t('module.adminPermissionsSaved'), user.username);
    } catch (err) {
      toast.error(t('module.adminPermissionsSaveFailed'), humanError(err, t('common.genericError'), locale));
    } finally {
      setSavingPermissionsFor(null);
    }
  };

  /** Matrix checkboxes update one role's grants immediately; the permission version forces other sessions to refresh. */
  const toggleMatrixPermission = async (roleId: string, key: string, granted: boolean) => {
    if (!canManageRoles || matrixSaving) return;
    const role = permissionMatrix.roles.find((item) => item.id === roleId);
    if (!role) return;
    const nextPermissions = granted
      ? [...role.permissions, key]
      : role.permissions.filter((item) => item !== key);
    const previous = permissionMatrix;
    setMatrixSaving(true);
    setPermissionMatrix((current) => ({
      ...current,
      roles: current.roles.map((item) => item.id === roleId
        ? { ...item, permissions: granted ? [...new Set([...item.permissions, key])] : item.permissions.filter((value) => value !== key) }
        : item),
    }));
    try {
      const next = await replaceAdminRolePermissions(roleId, nextPermissions);
      setPermissionMatrix(next);
      toast.success(t('module.adminMatrixSaved'), label(role.name));
    } catch (err) {
      setPermissionMatrix(previous);
      toast.error(t('module.adminMatrixSaveFailed'), humanError(err, t('common.genericError'), locale));
    } finally {
      setMatrixSaving(false);
    }
  };

  const openPassword = (user: AdminUser) => {
    setPasswordUser(user);
    setAdminNewPassword('');
    setPasswordError(null);
  };

  const submitPassword = async () => {
    if (!passwordUser) return;
    if (adminNewPassword.length < 10 || !/\p{L}/u.test(adminNewPassword) || !/\d/.test(adminNewPassword)) {
      setPasswordError(t('module.adminPasswordHint'));
      return;
    }
    setPasswordSaving(true);
    setPasswordError(null);
    try {
      await setAdminUserPassword(passwordUser.id, adminNewPassword);
      toast.success(t('module.adminPasswordSaved'), passwordUser.username);
      setPasswordUser(null);
      setAdminNewPassword('');
    } catch (err) {
      setPasswordError(humanError(err, t('module.adminPasswordSaveFailed'), locale));
    } finally {
      setPasswordSaving(false);
    }
  };

  const openAdd = () => {
    setNewUsername('');
    setNewEmail('');
    setNewFullName('');
    setNewDepartment('');
    setNewPhone('');
    setNewPassword('');
    setNewRoleIds([]);
    setCreateError(null);
    setAddOpen(true);
  };

  const submitNewUser = async () => {
    const username = newUsername.trim();
    if (username.length < 3) { setCreateError(t('module.adminUsernameRule')); return; }
    if (newPassword.length < 10 || !/\p{L}/u.test(newPassword) || !/\d/.test(newPassword)) { setCreateError(t('module.adminPasswordHint')); return; }
    setCreating(true);
    setCreateError(null);
    try {
      await createAdminUser({
        username,
        email: newEmail.trim() || undefined,
        password: newPassword,
        role_ids: newRoleIds,
        full_name: newFullName.trim() || undefined,
        department: newDepartment.trim() || undefined,
        phone: newPhone.trim() || undefined,
      });
      setAddOpen(false);
      toast.success(t('module.adminUserCreated'), username);
      await load();
    } catch (err) {
      setCreateError(humanError(err, t('module.adminUserCreateFailed'), locale));
    } finally {
      setCreating(false);
    }
  };

  const toggleUserStatus = async (user: AdminUser) => {
    const nextStatus = !user.is_active;
    const approved = await confirm({
      title: nextStatus ? t('module.adminActivateTitle') : t('module.adminDeactivateTitle'),
      message: nextStatus ? t('module.adminActivateMessage') : t('module.adminDeactivateMessage'),
      confirmLabel: nextStatus ? t('module.adminActivate') : t('module.adminDeactivate'),
      tone: nextStatus ? 'default' : 'danger',
    });
    if (!approved) return;
    setUpdatingStatusFor(user.id);
    try {
      const updated = await updateAdminUserStatus(user.id, nextStatus);
      setUsers((current) => current.map((item) => item.id === updated.id ? { ...item, is_active: updated.is_active } : item));
      toast.success(nextStatus ? t('module.adminActivated') : t('module.adminDeactivated'), user.username);
    } catch (err) {
      toast.error(t('module.adminStatusFailed'), humanError(err, t('common.genericError'), locale));
    } finally {
      setUpdatingStatusFor(null);
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title={t('nav.administrationPage')}
        subtitle={t('module.adminSubtitle')}
        actions={
          <>
            {canManageUsers && <Button variant="primary" size="sm" onClick={openAdd}><UserPlus className="h-4 w-4" aria-hidden="true" />{t('module.adminAddUser')}</Button>}
            <Button variant="secondary" size="sm" onClick={() => void load()} loading={loading}><RefreshCw className="h-4 w-4" aria-hidden="true" />{t('common.refresh')}</Button>
          </>
        }
      />

      {!session || (!canManageUsers && !canManageRoles) ? (
        <EmptyState title={t('module.adminNoAccess')} description={t('module.adminNoAccessDesc')} />
      ) : loading ? (
        <LoadingState />
      ) : error ? (
        <ErrorState message={error} onRetry={() => void load()} />
      ) : (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <SummaryCard icon={Users} label={t('module.adminUsersCount')} value={users.length.toLocaleString(intlLocale(locale))} />
            <SummaryCard icon={UserRound} label={t('module.adminActiveUsers')} value={activeUsers.toLocaleString(intlLocale(locale))} />
            <SummaryCard icon={ShieldCheck} label={t('module.adminRolesCount')} value={roles.length.toLocaleString(intlLocale(locale))} />
          </div>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.5fr)_minmax(280px,0.8fr)]">
            {canManageUsers && (
              <Card>
                <CardHeader title={t('module.adminUsersTitle')} subtitle={t('module.adminUsersSubtitle')} />
                <CardBody>
                  <input className="ax-input w-full" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t('module.adminSearchUsers')} aria-label={t('module.adminSearchUsers')} />
                  {filteredUsers.length === 0 ? <EmptyState title={t('module.adminNoUsers')} description={t('module.adminNoUsersDesc')} /> : (
                    <div className="divide-y divide-line" aria-live="polite">
                      {filteredUsers.map((user) => (
                        <div key={user.id} className="space-y-3 py-3 first:pt-0 last:pb-0">
                          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                            <div className="min-w-0">
                              <p className="font-semibold text-ink">{user.username}</p>
                              {user.full_name && <p className="text-sm text-ink">{user.full_name}</p>}
                              <p className="text-xs text-ink-muted">{user.email ?? t('module.adminNoEmail')} · {t('module.adminLastLogin')}: {formatDate(user.last_login)}</p>
                              {(user.department || user.phone) && (
                                <p className="text-xs text-ink-muted">
                                  {[user.department, user.phone].filter(Boolean).join(' · ')}
                                </p>
                              )}
                              <div className="mt-2 flex flex-wrap gap-1.5">
                                {user.roles.length ? user.roles.map((role) => <span key={role.id} className="rounded-full bg-brand-soft px-2 py-0.5 text-[11px] font-medium text-brand">{label(role.name)}</span>) : <span className="text-xs text-ink-faint">{t('module.adminNoRoles')}</span>}
                                {user.extra_permissions.length > 0 && (
                                  <span className="inline-flex items-center gap-1 rounded-full border border-brand/30 bg-surface px-2 py-0.5 text-[11px] font-medium text-brand">
                                    <KeyRound className="h-3 w-3" aria-hidden="true" />
                                    {t('module.adminExtraCount').replace('{count}', String(user.extra_permissions.length))}
                                  </span>
                                )}
                              </div>
                            </div>
                            <div className="flex shrink-0 flex-wrap gap-2">
                              {canManageRoles && <Button variant="ghost" size="sm" onClick={() => editingUserId === user.id ? setEditingUserId(null) : beginRoleEdit(user)}><Edit3 className="h-3.5 w-3.5" aria-hidden="true" />{editingUserId === user.id ? t('common.cancel') : t('module.adminEditRoles')}</Button>}
                              {canManageRoles && <Button variant="ghost" size="sm" onClick={() => editingPermissionsFor === user.id ? setEditingPermissionsFor(null) : beginPermissionEdit(user)}><KeyRound className="h-3.5 w-3.5" aria-hidden="true" />{t('module.adminEditPermissions')}</Button>}
                              <Button variant="ghost" size="sm" onClick={() => openPassword(user)}><KeyRound className="h-3.5 w-3.5" aria-hidden="true" />{t('module.adminChangePassword')}</Button>
                              <Button variant={user.is_active ? 'secondary' : 'primary'} size="sm" loading={updatingStatusFor === user.id} onClick={() => void toggleUserStatus(user)}>{user.is_active ? t('module.adminDeactivate') : t('module.adminActivate')}</Button>
                            </div>
                          </div>
                          {editingUserId === user.id && canManageRoles && (
                            <div className="rounded-xl border border-brand/20 bg-brand-soft/25 p-3">
                              <p className="mb-2 text-xs font-semibold text-ink">{t('module.adminChooseRoles')}</p>
                              <div className="grid gap-2 sm:grid-cols-2">
                                {roles.map((role) => (
                                  <Checkbox key={role.id} variant="card" checked={draftRoleIds.includes(role.id)} onChange={() => toggleDraftRole(role.id)} label={label(role.name)} />
                                ))}
                              </div>
                              <div className="mt-3 flex justify-end gap-2">
                                <Button variant="ghost" size="sm" onClick={() => setEditingUserId(null)}><X className="h-3.5 w-3.5" aria-hidden="true" />{t('common.cancel')}</Button>
                                <Button variant="primary" size="sm" loading={savingRolesFor === user.id} onClick={() => void saveRoles(user)}><Check className="h-3.5 w-3.5" aria-hidden="true" />{t('common.save')}</Button>
                              </div>
                            </div>
                          )}
                          {editingPermissionsFor === user.id && canManageRoles && (
                            <div className="space-y-3 rounded-xl border border-brand/20 bg-brand-soft/25 p-3">
                              <div>
                                <p className="text-xs font-semibold text-ink">{t('module.adminExtraTitle')}</p>
                                <p className="mt-1 text-xs text-ink-muted">{t('module.adminExtraDesc')}</p>
                              </div>
                              {permissionGroups.length === 0 ? (
                                <p className="rounded-lg border border-dashed border-line bg-surface px-3 py-3 text-xs text-ink-muted">{t('module.adminExtraEmpty')}</p>
                              ) : (
                                <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                                  {permissionGroups.map((group) => {
                                    const inherited = inheritedPermissions(user);
                                    return (
                                      <div key={group.module} className="rounded-lg border border-line bg-surface p-2">
                                        <p className="mb-2 px-1 text-[11px] font-semibold uppercase tracking-wide text-ink-muted">{t(permissionModuleLabelKey(group.module))}</p>
                                        <div className="grid gap-2">
                                          {group.keys.map((key) => {
                                            const fromRole = inherited.has(key);
                                            return (
                                              <Checkbox
                                                key={key}
                                                variant="card"
                                                checked={fromRole || draftExtraPermissions.includes(key)}
                                                disabled={fromRole}
                                                onChange={() => toggleDraftPermission(key)}
                                                title={key}
                                                label={
                                                  <span className="flex flex-wrap items-center gap-1.5">
                                                    <span>{permissionText(key)}</span>
                                                    {fromRole && <span className="rounded-full bg-brand-soft px-1.5 py-0.5 text-[10px] font-medium text-brand">{t('module.adminExtraFromRole')}</span>}
                                                  </span>
                                                }
                                              />
                                            );
                                          })}
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                              <div className="flex flex-wrap items-center justify-end gap-2">
                                {draftExtraPermissions.length > 0 && (
                                  <Button variant="ghost" size="sm" onClick={() => setDraftExtraPermissions([])}><X className="h-3.5 w-3.5" aria-hidden="true" />{t('module.adminExtraClear')}</Button>
                                )}
                                <Button variant="ghost" size="sm" onClick={() => setEditingPermissionsFor(null)}>{t('common.cancel')}</Button>
                                <Button variant="primary" size="sm" loading={savingPermissionsFor === user.id} onClick={() => void savePermissions(user)}><Check className="h-3.5 w-3.5" aria-hidden="true" />{t('common.save')}</Button>
                              </div>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </CardBody>
              </Card>
            )}

            {canManageRoles && (
              <Card>
                <CardHeader title={t('module.adminRolesTitle')} subtitle={t('module.adminRolesSubtitle')} />
                <CardBody>
                  {roles.length === 0 ? <EmptyState title={t('module.adminNoRoles')} description={t('module.adminNoRolesDesc')} /> : (
                    <div className="space-y-2">
                      {roles.map((role) => (
                        <div key={role.id} className="rounded-xl border border-line bg-surface-muted/35 p-3">
                          <p className="font-medium text-ink">{label(role.name)}</p>
                          {role.description && <p className="mt-1 text-xs text-ink-muted">{role.description}</p>}
                          {role.role_type && <p className="mt-2 text-[11px] text-ink-faint">{role.role_type}</p>}
                        </div>
                      ))}
                    </div>
                  )}
                </CardBody>
              </Card>
            )}
          </div>

          {canManageRoles && permissionGroups.length > 0 && (
            <Card>
              <CardHeader
                title={t('module.adminMatrixTitle')}
                subtitle={t('module.adminMatrixDesc')}
                actions={<Table2 className="h-4 w-4 text-brand" aria-hidden="true" />}
              />
              <CardBody>
                <div className="max-h-[30rem] overflow-auto rounded-lg border border-line">
                  <table className="w-full min-w-[720px] border-collapse text-xs">
                    <caption className="sr-only">{t('module.adminMatrixTitle')}</caption>
                    <thead className="sticky top-0 z-10 bg-surface-muted text-ink-muted">
                      <tr>
                        <th scope="col" className="border-b border-line px-3 py-2 text-start font-semibold">{t('module.adminMatrixPermission')}</th>
                        {permissionMatrix.roles.map((role) => (
                          <th key={role.id} scope="col" className="border-b border-line px-2 py-2 text-center font-semibold">{label(role.name)}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {permissionGroups.map((group) => (
                        <Fragment key={group.module}>
                          <tr>
                            <th scope="colgroup" colSpan={permissionMatrix.roles.length + 1} className="border-b border-line bg-brand-soft/40 px-3 py-1.5 text-start text-[11px] font-semibold uppercase tracking-wide text-brand">
                              {t(permissionModuleLabelKey(group.module))}
                            </th>
                          </tr>
                          {group.keys.map((key) => (
                            <tr key={key} className="border-b border-line/70 last:border-b-0">
                              <th scope="row" className="px-3 py-1.5 text-start font-normal text-ink" title={key}>{permissionText(key)}</th>
                              {permissionMatrix.roles.map((role) => (
                                <td key={role.id} className="px-2 py-1.5 text-center">
                                  <Checkbox
                                    checked={role.permissions.includes(key)}
                                    disabled={matrixSaving}
                                    onChange={(event) => void toggleMatrixPermission(role.id, key, event.target.checked)}
                                    aria-label={`${label(role.name)} — ${permissionText(key)}`}
                                    title={role.permissions.includes(key) ? t('module.adminMatrixGranted') : t('module.adminMatrixNotGranted')}
                                    className="mx-auto"
                                  />
                                </td>
                              ))}
                            </tr>
                          ))}
                        </Fragment>
                      ))}
                    </tbody>
                  </table>
                </div>
              </CardBody>
            </Card>
          )}
        </>
      )}
      <Modal
        open={addOpen}
        onClose={() => { if (!creating) setAddOpen(false); }}
        title={t('module.adminAddUserTitle')}
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setAddOpen(false)} disabled={creating}>{t('common.cancel')}</Button>
            <Button variant="primary" size="sm" loading={creating} onClick={() => void submitNewUser()}><UserPlus className="h-3.5 w-3.5" aria-hidden="true" />{t('module.adminCreateUser')}</Button>
          </>
        }
      >
        <form className="space-y-3" autoComplete="off" onSubmit={(event) => { event.preventDefault(); void submitNewUser(); }}>
          <Field label={t('module.adminUsername')} hint={t('module.adminUsernameRule')}>
            <Input value={newUsername} onChange={(event) => setNewUsername(event.target.value)} aria-label={t('module.adminUsername')} dir="ltr" autoComplete="off" maxLength={100} />
          </Field>
          <Field label={t('module.adminEmail')}>
            <Input type="email" value={newEmail} onChange={(event) => setNewEmail(event.target.value)} aria-label={t('module.adminEmail')} dir="ltr" autoComplete="off" maxLength={254} />
          </Field>
          <Field label={t('module.adminFullName')}>
            <Input value={newFullName} onChange={(event) => setNewFullName(event.target.value)} aria-label={t('module.adminFullName')} maxLength={120} />
          </Field>
          <Field label={t('module.adminDepartment')}>
            <Input value={newDepartment} onChange={(event) => setNewDepartment(event.target.value)} aria-label={t('module.adminDepartment')} maxLength={120} />
          </Field>
          <Field label={t('module.adminPhone')}>
            <Input value={newPhone} onChange={(event) => setNewPhone(event.target.value)} aria-label={t('module.adminPhone')} dir="ltr" maxLength={40} />
          </Field>
          <Field label={t('module.adminPassword')} hint={t('module.adminPasswordHint')}>
            <div className="flex gap-2">
              <Input value={newPassword} onChange={(event) => setNewPassword(event.target.value)} aria-label={t('module.adminPassword')} dir="ltr" autoComplete="new-password" maxLength={128} className="flex-1" />
              <Button type="button" variant="secondary" size="sm" onClick={() => setNewPassword(generatePassword())}><Wand2 className="h-3.5 w-3.5" aria-hidden="true" />{t('module.adminGeneratePassword')}</Button>
            </div>
          </Field>
          {canManageRoles && roles.length > 0 && (
            <div>
              <p className="ax-label mb-1">{t('module.adminRolesOptional')}</p>
              <div className="grid gap-2 sm:grid-cols-2">
                {roles.map((role) => (
                  <Checkbox key={role.id} variant="card" checked={newRoleIds.includes(role.id)} onChange={() => setNewRoleIds((current) => current.includes(role.id) ? current.filter((id) => id !== role.id) : [...current, role.id])} label={label(role.name)} />
                ))}
              </div>
            </div>
          )}
          {createError && <p role="alert" className="text-sm text-danger">{createError}</p>}
          <button type="submit" className="hidden" aria-hidden="true" tabIndex={-1} />
        </form>
      </Modal>
      <Modal
        open={passwordUser !== null}
        onClose={() => { if (!passwordSaving) setPasswordUser(null); }}
        title={t('module.adminChangePasswordTitle')}
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setPasswordUser(null)} disabled={passwordSaving}>{t('common.cancel')}</Button>
            <Button variant="primary" size="sm" loading={passwordSaving} onClick={() => void submitPassword()}>{t('common.save')}</Button>
          </>
        }
      >
        <form className="space-y-3" autoComplete="off" onSubmit={(event) => { event.preventDefault(); void submitPassword(); }}>
          <p className="text-sm text-ink-muted">
            {t('module.adminChangePasswordDesc')} <bdi className="font-medium text-ink">@{passwordUser?.username}</bdi>
          </p>
          <Field label={t('module.adminNewPassword')} hint={t('module.adminPasswordHint')}>
            <div className="flex gap-2">
              <Input
                type="text"
                value={adminNewPassword}
                onChange={(event) => setAdminNewPassword(event.target.value)}
                aria-label={t('module.adminNewPassword')}
                dir="ltr"
                autoComplete="new-password"
                maxLength={128}
                className="flex-1"
              />
              <Button type="button" variant="secondary" size="sm" onClick={() => setAdminNewPassword(generatePassword())}><Wand2 className="h-3.5 w-3.5" aria-hidden="true" />{t('module.adminGeneratePassword')}</Button>
            </div>
          </Field>
          {passwordError && <p role="alert" className="text-sm text-danger">{passwordError}</p>}
          <button type="submit" className="hidden" aria-hidden="true" tabIndex={-1} />
        </form>
      </Modal>
    </div>
  );
}

function SummaryCard({ icon: Icon, label, value }: { icon: typeof Users; label: string; value: string }) {
  return (
    <Card className="flex items-center gap-3">
      <span className="grid h-10 w-10 place-items-center rounded-xl bg-brand-soft text-brand"><Icon className="h-5 w-5" aria-hidden="true" /></span>
      <div><p className="text-xs text-ink-muted">{label}</p><p className="text-xl font-semibold text-ink">{value}</p></div>
    </Card>
  );
}
