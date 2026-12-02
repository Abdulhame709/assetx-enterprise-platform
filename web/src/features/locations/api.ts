/**
 * Locations feature API — hierarchical locations (ADR-005 materialized path).
 * Real backend endpoints: GET/POST/PATCH/DELETE /locations.
 */
import { http } from '@/lib/api/client';

export type LocationType = string;

export interface LocationNode {
  id: string;
  parent_id: string | null;
  name: string;
  location_type: LocationType;
  location_type_name_ar?: string | null;
  location_type_name_en?: string | null;
  location_type_icon_key?: string | null;
  path: string;
  full_path: string;
  level_number: number;
  responsible_person?: string | null;
  contact_info?: string | null;
  description?: string | null;
  is_active: boolean;
}

function asArray(raw: unknown): Record<string, unknown>[] {
  if (Array.isArray(raw)) return raw as Record<string, unknown>[];
  const o = raw as { items?: unknown[]; data?: unknown[] } | null;
  const list = o?.items ?? o?.data ?? [];
  return Array.isArray(list) ? (list as Record<string, unknown>[]) : [];
}

export function mapLocation(raw: unknown): LocationNode | null {
  const r = raw as Record<string, unknown>;
  if (!r || r.id == null) return null;
  return {
    id: String(r.id),
    parent_id: r.parent_id != null ? String(r.parent_id) : null,
    name: String(r.name ?? ''),
    location_type: String(r.location_type ?? 'room') as LocationType,
    location_type_name_ar: r.location_type_name_ar == null ? null : String(r.location_type_name_ar),
    location_type_name_en: r.location_type_name_en == null ? null : String(r.location_type_name_en),
    location_type_icon_key: r.location_type_icon_key == null ? null : String(r.location_type_icon_key),
    path: String(r.path ?? ''),
    full_path: String(r.full_path ?? r.name ?? ''),
    level_number: Number(r.level_number ?? 0),
    responsible_person: r.responsible_person == null ? null : String(r.responsible_person),
    contact_info: r.contact_info == null ? null : String(r.contact_info),
    description: r.description == null ? null : String(r.description),
    is_active: r.is_active !== false,
  };
}

export async function getLocations(): Promise<LocationNode[]> {
  const raw = await http.get<unknown>('/locations');
  return asArray(raw).map(mapLocation).filter((l): l is LocationNode => l !== null);
}

export interface CreateLocationInput {
  name: string;
  location_type?: LocationType;
  parent_id?: string | null;
  responsible_person?: string;
  contact_info?: string;
  description?: string;
}

export async function createLocation(input: CreateLocationInput): Promise<LocationNode> {
  const raw = await http.post<unknown>('/locations', {
    name: input.name.trim(),
    location_type: input.location_type,
    ...(input.parent_id ? { parent_id: input.parent_id } : {}),
    ...(input.responsible_person ? { responsible_person: input.responsible_person } : {}),
    ...(input.contact_info ? { contact_info: input.contact_info } : {}),
    ...(input.description ? { description: input.description } : {}),
  });
  const mapped = mapLocation(raw);
  if (!mapped) throw new Error('Unexpected server response');
  return mapped;
}

export async function updateLocation(
  id: string,
  input: {
    name?: string;
    location_type?: LocationType;
    responsible_person?: string;
    contact_info?: string;
    description?: string;
  },
): Promise<LocationNode> {
  const raw = await http.patch<unknown>(`/locations/${id}`, input);
  const mapped = mapLocation(raw);
  if (!mapped) throw new Error('Unexpected server response');
  return mapped;
}

export async function deleteLocation(id: string): Promise<void> {
  await http.del<unknown>(`/locations/${id}`);
}
