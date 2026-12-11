import { API_BASE_URL, http } from '@/lib/api/client';
import { currentReportLang } from '@/lib/api/report-lang';
import { filenameFromDisposition } from '@/lib/download';

export type ReportResource = 'assets' | 'movements' | 'inventory' | 'audit' | 'dashboard';
export type ReportFormat = 'csv' | 'xlsx' | 'pdf';
/** Printed page orientation: auto = landscape only for wide tables. */
export type ReportOrientation = 'auto' | 'portrait' | 'landscape';

/** Data-quality reports: each one lists assets or movements that look like input mistakes. */
export const DATA_QUALITY_RESOURCES = [
  'dq-duplicate-ids',
  'dq-missing-fields',
  'dq-naming',
  'dq-anomalies',
  'dq-stale',
  'dq-movements',
] as const;
export type DataQualityResource = (typeof DATA_QUALITY_RESOURCES)[number];

export function isDataQualityResource(value: string): value is DataQualityResource {
  return (DATA_QUALITY_RESOURCES as readonly string[]).includes(value);
}

/** Number of problems found by each data-quality check. */
export type DataQualitySummary = Record<DataQualityResource, number>;

export async function getDataQualitySummary(opts: { staleDays?: number; movementDays?: number } = {}): Promise<DataQualitySummary> {
  const params = new URLSearchParams();
  if (opts.staleDays) params.set('stale_days', String(opts.staleDays));
  if (opts.movementDays) params.set('movement_days', String(opts.movementDays));
  const qs = params.toString();
  return http.get<DataQualitySummary>(`/exports/data-quality/summary${qs ? `?${qs}` : ''}`);
}

/** Reports of the Report Center (asset-derived, filterable, viewable and printable). */
export type ReportCenterResource =
  | 'assets'
  | 'asset-locations'
  | 'asset-types'
  | 'duplicates'
  | 'inventory-form'
  | 'employee-custody'
  | DataQualityResource;
export type AnyReportResource = ReportResource | ReportCenterResource;

export type AssetSortKey = 'location' | 'category' | 'name' | 'status' | 'employee' | 'code' | 'price';

/**
 * Filters a Report Center report understands. `employee_id` is an employee id,
 * or 'none' for assets that have no employee. Empty values are never sent.
 */
export interface ReportFilters {
  location_id?: string;
  /** Explicit set of locations (field inventory plans); exact match by default. */
  location_ids?: string[];
  /** With location_ids: include every descendant of the selected locations. */
  include_sub_locations?: boolean;
  /** Inclusive location range: from/to ids (tree order, with descendants of both). */
  location_from_id?: string;
  location_to_id?: string;
  location_scope?: 'main' | 'sub';
  category_id?: string;
  status_id?: string;
  employee_id?: string;
  q?: string;
  sort_by?: AssetSortKey;
  sort_dir?: 'asc' | 'desc';
  blank_rows?: number;
  /** Look-back period in days (stale assets: not seen for; suspicious movements: window). */
  days?: number;
  /** 'location': main location, its sub-locations and the assets in each, as nested bands. */
  group_by?: 'location' | 'employee';
}

export interface ReportPreview {
  resource: ReportCenterResource;
  title: string;
  organizationName: string;
  filtersText: string;
  /** page orientation the printed file will use */
  orientation?: ReportOrientation;
  /** organization setting: print the signature strip at the bottom of every page */
  signatures?: boolean;
  /** signature slot labels the organization saved for this report (defaults when absent) */
  signatureLabels?: string[];
  userName?: string;
  generatedAt?: string;
  columns: Array<{ key: string; label: string }>;
  /** Detail rows, and band rows ({ __group, __level, __count }) when grouped by location. */
  rows: Array<Record<string, unknown>>;
  total: number;
  truncated: boolean;
}

export interface LocationBand {
  __group: string;
  __level: number;
  __count: number;
  /** additive totals of the group (quantity, purchase value…) when the report asks for them */
  __sums?: Record<string, number>;
}

export function isBandRow(row: Record<string, unknown>): row is Record<string, unknown> & LocationBand {
  return '__group' in row;
}

/** Query-string pairs for the filters, skipping anything empty. */
export function filterParams(filters?: ReportFilters): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  if (!filters) return out;
  for (const [key, value] of Object.entries(filters)) {
    if (value === undefined || value === null || value === '' || value === 0) continue;
    out.push([key, String(value)]);
  }
  return out;
}

export type ReportProfileId = 'executive' | 'finance' | 'auditor' | 'inventory' | 'compliance';

export interface ReportColumn {
  key: string;
  label: string;
  order: number;
}

export interface ReportSort {
  field: string;
  dir: 'asc' | 'desc';
}

export type ReportAggregation = 'count' | 'sum' | 'avg' | 'min' | 'max';

export interface ReportGroup {
  field: string;
  aggregate?: ReportAggregation;
  valueField?: string;
}

export interface ReportDefinition {
  id: string;
  name: string;
  resource: AnyReportResource;
  format: ReportFormat;
  columns: Array<{ field: string; label?: string }>;
  sorting?: ReportSort[];
  grouping?: ReportGroup[];
  filters?: Array<Record<string, unknown>>;
}

export interface ReportExportInput {
  resource: AnyReportResource;
  format: ReportFormat;
  limit?: number;
  filters?: ReportFilters;
  summary?: string;
  profile?: ReportProfileId;
  columns?: ReportColumn[];
  sorting?: ReportSort[];
  grouping?: ReportGroup[];
  /** printed page orientation; omit to use the tenant setting */
  orientation?: ReportOrientation;
  /** live layout of the Reports workspace: printed table font size in points */
  fontSize?: number;
  /** live layout: printed row height in points */
  rowHeight?: number;
  /** live layout: column key → share of the table width in percent */
  columnWidths?: Record<string, number>;
}

export type AiReportResource = 'assets' | 'dashboard';
export type AiSummarySource = 'llm' | 'deterministic';

export interface ReportAiSummary {
  source: AiSummarySource;
  provider: string;
  model: string | null;
  summary: string;
  key_findings: string[];
  warnings: string[];
  confidence: number;
  evidence: string[];
  generated_at: string;
}

export async function generateReportAiSummary(resource: AiReportResource): Promise<ReportAiSummary> {
  return http.post<ReportAiSummary>('/ai/reports/summary', { resource });
}

/** The report definition (profile, columns, sorting, grouping) as query-string pairs. */
function appendDefinition(
  params: URLSearchParams,
  { profile, columns, sorting, grouping, fontSize, rowHeight, columnWidths }: Pick<ReportExportInput, 'profile' | 'columns' | 'sorting' | 'grouping' | 'fontSize' | 'rowHeight' | 'columnWidths'>,
): void {
  if (profile) params.set('profile', profile);
  if (columns && columns.length > 0) params.set('columns', JSON.stringify(columns));
  if (sorting && sorting.length > 0) params.set('sorting', JSON.stringify(sorting));
  if (grouping && grouping.length > 0) params.set('grouping', JSON.stringify(grouping));
  // The printed file uses the layout currently shown on screen, not only the saved one.
  if (fontSize !== undefined) params.set('font_size', String(fontSize));
  if (rowHeight !== undefined) params.set('row_height', String(rowHeight));
  if (columnWidths && Object.keys(columnWidths).length > 0) params.set('widths', JSON.stringify(columnWidths));
}

/**
 * Print the server-made PDF of a resource: it carries the organization header,
 * a real data table, page numbers and correct right-to-left layout, unlike
 * printing the on-screen page. The PDF is loaded in a hidden frame and the
 * browser print dialog is opened; if the frame cannot print, the PDF opens in a
 * new tab instead.
 */
export async function printReportExport(
  resource: AnyReportResource,
  limit = 10000,
  extra: Pick<ReportExportInput, 'filters' | 'summary' | 'profile' | 'columns' | 'sorting' | 'grouping' | 'orientation' | 'fontSize' | 'rowHeight' | 'columnWidths'> = {},
): Promise<void> {
  const { tokenStore } = await import('@/lib/auth/token-store');
  const token = tokenStore.getAccess();
  const params = new URLSearchParams({ format: 'pdf', limit: String(limit), lang: currentReportLang() });
  appendDefinition(params, extra);
  if (extra.orientation) params.set('orientation', extra.orientation);
  for (const [key, value] of filterParams(extra.filters)) params.set(key, value);
  if (extra.summary) params.set('summary', extra.summary);
  const response = await fetch(`${API_BASE_URL}/exports/${resource}?${params.toString()}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!response.ok) throw new Error(`Print failed (${response.status})`);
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

/** On-screen view of a Report Center report: the same filters and columns as the printed file. */
export async function getReportPreview(
  resource: ReportCenterResource,
  query: Pick<ReportExportInput, 'filters' | 'profile' | 'columns' | 'sorting' | 'grouping' | 'orientation'> = {},
): Promise<ReportPreview> {
  const params = new URLSearchParams({ lang: currentReportLang() });
  appendDefinition(params, query);
  if (query.orientation) params.set('orientation', query.orientation);
  for (const [key, value] of filterParams(query.filters)) params.set(key, value);
  const raw = (await http.get<unknown>(`/exports/preview/${resource}?${params.toString()}`)) as Record<string, unknown>;
  const columns = Array.isArray(raw.columns) ? (raw.columns as Array<Record<string, unknown>>) : [];
  return {
    resource,
    title: String(raw.title ?? ''),
    organizationName: String(raw.organizationName ?? ''),
    filtersText: String(raw.filtersText ?? ''),
    orientation: raw.orientation === 'portrait' || raw.orientation === 'landscape' || raw.orientation === 'auto'
      ? raw.orientation
      : undefined,
    signatures: raw.signatures === true,
    signatureLabels: Array.isArray(raw.signatureLabels)
      ? (raw.signatureLabels as unknown[]).filter((label): label is string => typeof label === 'string')
      : undefined,
    userName: typeof raw.userName === 'string' ? raw.userName : undefined,
    generatedAt: typeof raw.generatedAt === 'string' ? raw.generatedAt : undefined,
    columns: columns.map((c) => ({ key: String(c.key ?? ''), label: String(c.label ?? c.key ?? '') })),
    rows: Array.isArray(raw.rows) ? (raw.rows as Array<Record<string, unknown>>) : [],
    total: Number(raw.total ?? 0),
    truncated: raw.truncated === true,
  };
}

/** Download a tenant-scoped report from the backend export stream. */
export async function downloadReportExport({ resource, format, limit = 10000, profile, columns, sorting, grouping, filters, summary, orientation, fontSize, rowHeight, columnWidths }: ReportExportInput): Promise<void> {
  const { tokenStore } = await import('@/lib/auth/token-store');
  const token = tokenStore.getAccess();
  const params = new URLSearchParams({ format, limit: String(limit) });
  appendDefinition(params, { profile, columns, sorting, grouping, fontSize, rowHeight, columnWidths });
  params.set('lang', currentReportLang());
  if (orientation) params.set('orientation', orientation);
  for (const [key, value] of filterParams(filters)) params.set(key, value);
  if (summary) params.set('summary', summary);
  const response = await fetch(`${API_BASE_URL}/exports/${resource}?${params.toString()}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!response.ok) {
    // Read the response body (JSON { error: { message } }) so the real cause
    // of a failed export is shown instead of a generic status code.
    let detail = '';
    try {
      const body = await response.json();
      detail = typeof body?.error?.message === 'string' ? body.error.message : '';
    } catch {
      detail = '';
    }
    throw new Error(`Export failed (${response.status})${detail ? ': ' + detail.slice(0, 300) : ''}`);
  }

  const blob = await response.blob();
  const disposition = response.headers.get('Content-Disposition') ?? '';
  const filename = filenameFromDisposition(disposition, `${resource}-export.${format}`);
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}
