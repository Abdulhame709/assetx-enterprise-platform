/**
 * Reference data API layer — shared lookup/master-data fetchers used by
 * asset forms, filters and master-data screens (real backend only).
 * Raw responses are normalized here; pages never see backend variance.
 */
import { http } from '@/lib/api/client';

export interface ReferenceStatus { id: string; name: string; color: string | null; code?: string | null; description?: string | null; is_active: boolean; }
export interface ReferenceEmployee { id: string; name: string; department: string | null; phone: string | null; email: string | null; job_title?: string | null; employee_code?: string | null; }
export interface ReferenceModel { id: string; name: string; category_id: string | null; sub_type_id: string | null; manufacturer?: string | null; supplier?: string | null; description?: string | null; code?: string | null; }

function asArray(raw: unknown): Record<string, unknown>[] {
  if (Array.isArray(raw)) return raw as Record<string, unknown>[];
  const o = raw as { items?: unknown[]; data?: unknown[] } | null;
  const list = o?.items ?? o?.data ?? [];
  return Array.isArray(list) ? (list as Record<string, unknown>[]) : [];
}

export async function getStatuses(): Promise<ReferenceStatus[]> {
  const raw = await http.get<unknown>('/statuses');
  return asArray(raw).map(mapStatus).filter((s) => s.id !== '');
}

function mapStatus(raw: unknown): ReferenceStatus {
  const s = (raw ?? {}) as Record<string, unknown>;
  return {
    id: String(s.id ?? ''),
    name: String(s.name ?? ''),
    color: s.color != null ? String(s.color) : null,
    code: s.code != null ? String(s.code) : null,
    description: s.description != null ? String(s.description) : null,
    is_active: s.is_active !== false,
  };
}

export async function createStatus(input: { name: string; color?: string; code?: string; description?: string }): Promise<ReferenceStatus> {
  return mapStatus(await http.post<unknown>('/statuses', input));
}

export async function updateStatus(id: string, input: { name?: string; color?: string; code?: string; description?: string }): Promise<ReferenceStatus> {
  return mapStatus(await http.patch<unknown>(`/statuses/${id}`, input));
}

export async function deleteStatus(id: string): Promise<void> {
  await http.del(`/statuses/${id}`);
}

export async function getEmployees(): Promise<ReferenceEmployee[]> {
  const raw = await http.get<unknown>('/employees');
  return asArray(raw).map(mapEmployee).filter((e) => e.id !== '');
}

function mapEmployee(raw: unknown): ReferenceEmployee {
  const e = (raw ?? {}) as Record<string, unknown>;
  return {
    id: String(e.id ?? ''), name: String(e.name ?? ''),
    department: e.department != null ? String(e.department) : null,
    phone: e.phone != null ? String(e.phone) : null,
    email: e.email != null ? String(e.email) : null,
    job_title: e.job_title != null ? String(e.job_title) : null,
    employee_code: e.employee_code != null ? String(e.employee_code) : null,
  };
}

export async function createEmployee(input: { name: string; department?: string; phone?: string; email?: string; job_title?: string; employee_code?: string }): Promise<ReferenceEmployee> {
  return mapEmployee(await http.post<unknown>('/employees', input));
}

export async function updateEmployee(id: string, input: { name?: string; department?: string; phone?: string; email?: string; job_title?: string; employee_code?: string }): Promise<ReferenceEmployee> {
  return mapEmployee(await http.patch<unknown>(`/employees/${id}`, input));
}

export async function deleteEmployee(id: string): Promise<void> {
  await http.del(`/employees/${id}`);
}

function mapModel(raw: unknown): ReferenceModel {
  const m = (raw ?? {}) as Record<string, unknown>;
  return {
    id: String(m.id ?? ''),
    name: String(m.name ?? ''),
    category_id: m.category_id != null ? String(m.category_id) : null,
    sub_type_id: m.sub_type_id != null ? String(m.sub_type_id) : null,
    manufacturer: m.manufacturer != null ? String(m.manufacturer) : null,
    supplier: m.supplier != null ? String(m.supplier) : null,
    description: m.description != null ? String(m.description) : null,
    code: m.code != null ? String(m.code) : null,
  };
}

export async function getModels(): Promise<ReferenceModel[]> {
  const raw = await http.get<unknown>('/models');
  return asArray(raw).map(mapModel).filter((m) => m.id !== '');
}

export async function createModel(input: { name: string; category_id?: string; manufacturer?: string; supplier?: string; description?: string; code?: string }): Promise<ReferenceModel> {
  return mapModel(await http.post<unknown>('/models', input));
}

export async function updateModel(id: string, input: { name?: string; category_id?: string; manufacturer?: string; supplier?: string; description?: string; code?: string }): Promise<ReferenceModel> {
  return mapModel(await http.patch<unknown>(`/models/${id}`, input));
}
