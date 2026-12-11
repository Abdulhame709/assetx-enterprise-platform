/**
 * Field inventory plans API — a saved visit day + locations selection that prints
 * the existing inventory form grouped by location.
 */
import { API_BASE_URL, http } from '@/lib/api/client';
import { currentReportLang } from '@/lib/api/report-lang';
import { filenameFromDisposition } from '@/lib/download';
import type { ReportOrientation, ReportPreview } from '@/features/reports/api';

export type PlanStatus = 'draft' | 'ready' | 'printed' | 'approved';
export type PlanRowHeight = 'compact' | 'normal' | 'tall';

export interface PlanPresentationColumn {
  key: string;
  visible: boolean;
}

/** Phase 3 layout saved with a plan; columns are the full print order. */
export interface PlanPresentation {
  version: 1;
  columns: PlanPresentationColumn[];
  row_height: PlanRowHeight;
  orientation: ReportOrientation;
  /** 0 = fit as many rows per page as the paper allows */
  rows_per_page: number;
  show_totals: boolean;
  /** table font size in points (7–16) */
  font_size: number;
  /** exact printed row height in points (16–64) */
  row_height_points: number;
  /** per-column share of the table width (percent) */
  column_widths: Record<string, number>;
  /** extra blank numbered lines after a location (location id → count) */
  blank_rows: Record<string, number>;
}

/** Saved print layout returned with the plan preview. */
export interface PlanPreviewLayout {
  fontSize: number;
  rowHeight: number;
  columnWidths: Record<string, number>;
}

export interface PlanPreview extends ReportPreview {
  layout: PlanPreviewLayout;
}

export const PLAN_MIN_FONT_SIZE = 7;
export const PLAN_MAX_FONT_SIZE = 16;
export const PLAN_MIN_ROW_HEIGHT = 16;
export const PLAN_MAX_ROW_HEIGHT = 64;
export const PLAN_MIN_COLUMN_WIDTH = 3;
export const PLAN_MAX_COLUMN_WIDTH = 60;
export const PLAN_MAX_BLANK_ROWS = 50;

export interface PlanLocation {
  location_id: string;
  path_snapshot: string | null;
  /** 0-based pick order (walking route). */
  sort_order: number;
  name: string;
  full_path: string;
  current_path: string;
  is_active: boolean;
  moved: boolean;
}

export interface FieldInventoryPlan {
  id: string;
  tenant_id: string;
  title: string;
  planned_date: string;
  include_sub_locations: boolean;
  hidden_columns: string[];
  presentation: PlanPresentation;
  status: PlanStatus;
  notes: string | null;
  /** Annual inventory cycle the plan was approved into. */
  cycle_id: string | null;
  approved_at: string | null;
  approved_by: string | null;
  approved_assets: number;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  locations: PlanLocation[];
}

/** Result of approving a plan into the annual cycle. */
export interface PlanApproval {
  plan: FieldInventoryPlan;
  cycle: { id: string; year: number; status: string };
  added_assets: number;
  already_approved: boolean;
}

export interface LocationCount {
  location_id: string;
  direct_count: number;
  total_count: number;
}

export interface PlanLocationConflict {
  location_id: string;
  full_path: string;
  plan_id: string;
  plan_title: string;
  planned_date: string;
  status: PlanStatus;
}

export interface PlanCounts {
  include_sub_locations: boolean;
  total_assets: number;
  locations: LocationCount[];
}

export type PlanWarningCode = 'LOCATION_INACTIVE' | 'LOCATION_MOVED' | 'LOCATION_EMPTY' | 'PLAN_EMPTY';

export interface PlanSummary {
  plan: FieldInventoryPlan;
  counts: PlanCounts;
  max_assets: number;
  exceeds_limit: boolean;
  warnings: Array<{ code: PlanWarningCode; location_id?: string }>;
}

export interface PlanInput {
  title: string;
  planned_date: string;
  include_sub_locations: boolean;
  notes?: string | null;
  /** Inventory-form column keys the printed plan hides (legacy plans). */
  hidden_columns?: string[];
  presentation?: PlanPresentation;
  location_ids: string[];
}

export interface PlanLocationOption {
  id: string;
  name: string;
  full_path: string;
  level_number: number;
  is_active: boolean;
}

export async function listFieldInventoryPlans(): Promise<FieldInventoryPlan[]> {
  const raw = await http.get<unknown>('/field-inventory-plans');
  return Array.isArray(raw) ? (raw as FieldInventoryPlan[]) : [];
}

/** Location picker options; available with inventory.view alone. */
export async function listFieldInventoryLocations(): Promise<PlanLocationOption[]> {
  const raw = await http.get<unknown>('/field-inventory-plans/locations');
  return Array.isArray(raw) ? (raw as PlanLocationOption[]) : [];
}

export async function getFieldInventoryPlan(id: string): Promise<FieldInventoryPlan> {
  return http.get<FieldInventoryPlan>(`/field-inventory-plans/${id}`);
}

export async function getFieldInventoryPlanSummary(id: string): Promise<PlanSummary> {
  return http.get<PlanSummary>(`/field-inventory-plans/${id}/summary`);
}

/** On-screen preview of the saved plan, available with inventory.view alone. */
export async function getFieldInventoryPlanPreview(
  id: string,
  orientation?: ReportOrientation,
): Promise<PlanPreview> {
  const params = new URLSearchParams({ lang: currentReportLang() });
  if (orientation) params.set('orientation', orientation);
  const raw = await http.get<Record<string, unknown>>(
    `/field-inventory-plans/${id}/preview?${params.toString()}`,
  );
  const columns = Array.isArray(raw.columns) ? raw.columns as Array<Record<string, unknown>> : [];
  const columnWidths = raw.columnWidths && typeof raw.columnWidths === 'object' && !Array.isArray(raw.columnWidths)
    ? raw.columnWidths as Record<string, number>
    : {};
  return {
    resource: 'inventory-form',
    title: String(raw.title ?? ''),
    organizationName: String(raw.organizationName ?? ''),
    filtersText: String(raw.filtersText ?? ''),
    orientation: raw.orientation === 'portrait' || raw.orientation === 'landscape' || raw.orientation === 'auto'
      ? raw.orientation
      : undefined,
    signatures: raw.signatures === true,
    userName: typeof raw.userName === 'string' ? raw.userName : undefined,
    generatedAt: typeof raw.generatedAt === 'string' ? raw.generatedAt : undefined,
    columns: columns.map((column) => ({ key: String(column.key ?? ''), label: String(column.label ?? column.key ?? '') })),
    rows: Array.isArray(raw.rows) ? raw.rows as Array<Record<string, unknown>> : [],
    total: Number(raw.total ?? 0),
    truncated: raw.truncated === true,
    layout: {
      fontSize: Number(raw.fontSize ?? 9),
      rowHeight: Number(raw.rowHeight ?? 26),
      columnWidths,
    },
  };
}

/** Saved plans that already use any of these exact locations (the current plan is excluded). */
export async function findFieldInventoryLocationConflicts(
  locationIds: string[],
  excludePlanId?: string | null,
): Promise<PlanLocationConflict[]> {
  if (locationIds.length === 0) return [];
  const raw = await http.post<unknown>('/field-inventory-plans/location-conflicts', {
    location_ids: locationIds,
    ...(excludePlanId ? { exclude_plan_id: excludePlanId } : {}),
  });
  return Array.isArray(raw) ? (raw as PlanLocationConflict[]) : [];
}

export async function getFieldInventoryCounts(
  locationIds: string[],
  includeSubLocations: boolean,
): Promise<PlanCounts> {
  return http.post<PlanCounts>('/field-inventory-plans/counts', {
    location_ids: locationIds,
    include_sub_locations: includeSubLocations,
  });
}

export async function createFieldInventoryPlan(input: PlanInput): Promise<FieldInventoryPlan> {
  return http.post<FieldInventoryPlan>('/field-inventory-plans', input);
}

export async function updateFieldInventoryPlan(id: string, input: Partial<PlanInput>): Promise<FieldInventoryPlan> {
  return http.patch<FieldInventoryPlan>(`/field-inventory-plans/${id}`, input);
}

export async function deleteFieldInventoryPlan(id: string): Promise<void> {
  await http.del<unknown>(`/field-inventory-plans/${id}`);
}

/**
 * Approve the plan into the annual inventory cycle and snapshot its assets.
 * Idempotent: a second call reports `already_approved` and adds nothing.
 */
export async function approveFieldInventoryPlan(id: string): Promise<PlanApproval> {
  return http.post<PlanApproval>(`/field-inventory-plans/${id}/approve`, {});
}

/** Plans merged into one annual cycle (cycle detail page). */
export async function listFieldInventoryPlansByCycle(cycleId: string): Promise<FieldInventoryPlan[]> {
  const raw = await http.get<unknown>(`/field-inventory-plans/by-cycle/${cycleId}`);
  return Array.isArray(raw) ? (raw as FieldInventoryPlan[]) : [];
}

async function planFileResponse(
  id: string,
  format: 'pdf' | 'xlsx' | 'csv',
  orientation?: ReportOrientation,
): Promise<Response> {
  const { tokenStore } = await import('@/lib/auth/token-store');
  const token = tokenStore.getAccess();
  const params = new URLSearchParams({ format, lang: currentReportLang() });
  if (orientation) params.set('orientation', orientation);
  const response = await fetch(`${API_BASE_URL}/field-inventory-plans/${id}/export?${params.toString()}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!response.ok) {
    let detail = '';
    try {
      const body = await response.json();
      detail = typeof body?.error?.message === 'string' ? body.error.message : '';
    } catch {
      detail = '';
    }
    throw new Error(`Export failed (${response.status})${detail ? ': ' + detail.slice(0, 300) : ''}`);
  }
  return response;
}

/**
 * The real PDF for an inline preview. Showing the generated file (not an HTML
 * approximation) is what makes the preview match the printed page exactly.
 */
export async function fetchFieldInventoryPlanPdf(
  id: string,
  orientation?: ReportOrientation,
): Promise<Blob> {
  const response = await planFileResponse(id, 'pdf', orientation);
  return response.blob();
}

/** Print the saved plan through the server-made PDF, like the Reports page does. */
export async function printFieldInventoryPlan(id: string, orientation?: ReportOrientation): Promise<void> {
  const response = await planFileResponse(id, 'pdf', orientation);
  const blob = new Blob([await response.blob()], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;inset-inline-end:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
  const cleanup = () => {
    window.setTimeout(() => {
      frame.remove();
      URL.revokeObjectURL(url);
    }, 60_000);
  };
  frame.onload = () => {
    try {
      frame.contentWindow?.focus();
      frame.contentWindow?.print();
    } catch {
      window.open(url, '_blank');
    }
    cleanup();
  };
  frame.src = url;
  document.body.appendChild(frame);
}

export async function downloadFieldInventoryPlan(
  id: string,
  format: 'xlsx' | 'csv',
  orientation?: ReportOrientation,
): Promise<void> {
  const response = await planFileResponse(id, format, orientation);
  const disposition = response.headers.get('Content-Disposition') ?? '';
  const filename = filenameFromDisposition(disposition, `field-inventory-plan.${format}`);
  const url = URL.createObjectURL(await response.blob());
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}
