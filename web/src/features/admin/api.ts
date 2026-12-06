import { http } from '@/lib/api/client';

export interface AdminRole {
  id: string;
  name: string;
  role_type: string | null;
  description: string | null;
}

export interface AdminUser {
  id: string;
  username: string;
  email: string | null;
  full_name: string | null;
  department: string | null;
  phone: string | null;
  employee_id: string | null;
  is_active: boolean;
  last_login: string | null;
  created_at: string;
  roles: Array<{ id: string; name: string }>;
  /** Direct grants on top of the role permissions. */
  extra_permissions: string[];
}

export interface AdminPermissionMatrix {
  permissions: string[];
  roles: Array<AdminRole & { permissions: string[] }>;
}

function asArray(raw: unknown): Record<string, unknown>[] {
  if (Array.isArray(raw)) return raw as Record<string, unknown>[];
  const value = raw as { items?: unknown[]; data?: unknown[] } | null;
  const list = value?.items ?? value?.data ?? [];
  return Array.isArray(list) ? list as Record<string, unknown>[] : [];
}

function mapRole(raw: Record<string, unknown>): AdminRole {
  return {
    id: String(raw.id ?? ''),
    name: String(raw.name ?? ''),
    role_type: raw.role_type == null ? null : String(raw.role_type),
    description: raw.description == null ? null : String(raw.description),
  };
}

function mapUser(raw: Record<string, unknown>): AdminUser {
  const rawRoles = Array.isArray(raw.roles) ? raw.roles : [];
  const rawExtras = Array.isArray(raw.extra_permissions) ? raw.extra_permissions : [];
  return {
    id: String(raw.id ?? ''),
    username: String(raw.username ?? ''),
    email: raw.email == null ? null : String(raw.email),
    full_name: raw.full_name == null ? null : String(raw.full_name),
    department: raw.department == null ? null : String(raw.department),
    phone: raw.phone == null ? null : String(raw.phone),
    employee_id: raw.employee_id == null ? null : String(raw.employee_id),
    is_active: raw.is_active !== false,
    last_login: raw.last_login == null ? null : String(raw.last_login),
    created_at: String(raw.created_at ?? ''),
    roles: rawRoles
      .map((role) => {
        const value = (role ?? {}) as Record<string, unknown>;
        return { id: String(value.id ?? ''), name: String(value.name ?? '') };
      })
      .filter((role) => role.id !== ''),
    extra_permissions: rawExtras.map(String).filter((key) => key !== ''),
  };
}

export async function listAdminUsers(): Promise<AdminUser[]> {
  const raw = await http.get<unknown>('/users/admin/users');
  return asArray(raw).map(mapUser).filter((user) => user.id !== '');
}

export async function listAdminRoles(): Promise<AdminRole[]> {
  const raw = await http.get<unknown>('/users/admin/roles');
  return asArray(raw).map(mapRole).filter((role) => role.id !== '');
}

function mapMatrix(raw: unknown): AdminPermissionMatrix {
  const value = (raw ?? {}) as Record<string, unknown>;
  const permissions = Array.isArray(value.permissions) ? value.permissions.map(String).filter(Boolean) : [];
  const roles = Array.isArray(value.roles)
    ? value.roles.map((entry) => {
      const role = mapRole((entry ?? {}) as Record<string, unknown>);
      const rawPermissions = (entry as Record<string, unknown> | null)?.permissions;
      return {
        ...role,
        permissions: Array.isArray(rawPermissions) ? rawPermissions.map(String).filter(Boolean) : [],
      };
    }).filter((role) => role.id !== '')
    : [];
  return { permissions, roles };
}

export async function listAdminPermissions(): Promise<AdminPermissionMatrix> {
  return mapMatrix(await http.get<unknown>('/users/admin/permissions'));
}

/** Grant/revoke a role's permissions from the matrix; returns the refreshed matrix. */
export async function replaceAdminRolePermissions(roleId: string, permissions: string[]): Promise<AdminPermissionMatrix> {
  return mapMatrix(await http.patch<unknown>(`/users/admin/roles/${roleId}/permissions`, { permissions }));
}

export interface NewAdminUser {
  username: string;
  email?: string;
  password: string;
  role_ids?: string[];
  full_name?: string;
  department?: string;
  phone?: string;
}

export async function createAdminUser(input: NewAdminUser): Promise<{ id: string; username: string; role_ids: string[] }> {
  const body: Record<string, unknown> = { username: input.username, password: input.password };
  if (input.email) body.email = input.email;
  if (input.full_name) body.full_name = input.full_name;
  if (input.department) body.department = input.department;
  if (input.phone) body.phone = input.phone;
  if (input.role_ids?.length) body.role_ids = input.role_ids;
  const raw = await http.post<unknown>('/users/admin/users', body);
  const value = (raw ?? {}) as Record<string, unknown>;
  return {
    id: String(value.id ?? ''),
    username: String(value.username ?? input.username),
    role_ids: Array.isArray(value.role_ids) ? value.role_ids.map(String) : [],
  };
}

export async function updateAdminUserStatus(id: string, isActive: boolean): Promise<Pick<AdminUser, 'id' | 'username' | 'is_active'>> {
  const raw = await http.patch<unknown>(`/users/admin/users/${id}/status`, { is_active: isActive });
  const value = (raw ?? {}) as Record<string, unknown>;
  return { id: String(value.id ?? id), username: String(value.username ?? ''), is_active: value.is_active !== false };
}

export async function replaceAdminUserRoles(id: string, roleIds: string[]): Promise<AdminUser[]> {
  const raw = await http.patch<unknown>(`/users/admin/users/${id}/roles`, { role_ids: roleIds });
  return asArray(raw).map(mapUser).filter((user) => user.id !== '');
}

export async function replaceAdminUserPermissions(id: string, permissions: string[]): Promise<AdminUser[]> {
  const raw = await http.patch<unknown>(`/users/admin/users/${id}/permissions`, { permissions });
  return asArray(raw).map(mapUser).filter((user) => user.id !== '');
}

export async function setAdminUserPassword(id: string, newPassword: string): Promise<void> {
  await http.patch<unknown>(`/users/admin/users/${id}/password`, { new_password: newPassword });
}

export async function changeOwnPassword(currentPassword: string, newPassword: string): Promise<void> {
  await http.patch<unknown>('/users/password', {
    current_password: currentPassword,
    new_password: newPassword,
  });
}
