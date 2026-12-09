import { apiFetch, http } from '@/lib/api/client';

export type ReportOrientation = 'auto' | 'portrait' | 'landscape';

export interface OrganizationSettings {
  organization_name: string;
  logo: string | null;
  report_signatures: boolean;
  report_orientation: ReportOrientation;
}

export interface Branding {
  organization_name: string;
  logo: string | null;
}

const ORIENTATIONS: ReportOrientation[] = ['auto', 'portrait', 'landscape'];

export function mapSettings(raw: unknown): OrganizationSettings {
  const value = (raw ?? {}) as Record<string, unknown>;
  const orientation = String(value.report_orientation ?? 'auto') as ReportOrientation;
  return {
    organization_name: String(value.organization_name ?? ''),
    logo: typeof value.logo === 'string' && value.logo ? value.logo : null,
    report_signatures: value.report_signatures === true,
    report_orientation: ORIENTATIONS.includes(orientation) ? orientation : 'auto',
  };
}

export async function getSettings(): Promise<OrganizationSettings> {
  return mapSettings(await http.get<unknown>('/settings'));
}

export async function getBranding(): Promise<Branding> {
  const s = mapSettings(await http.get<unknown>('/settings/branding'));
  return { organization_name: s.organization_name, logo: s.logo };
}

export async function updateSettings(
  patch: Partial<Pick<OrganizationSettings, 'organization_name' | 'report_signatures' | 'report_orientation'>>,
): Promise<OrganizationSettings> {
  return mapSettings(await http.patch<unknown>('/settings', patch));
}

export async function setLogo(dataUri: string): Promise<OrganizationSettings> {
  return mapSettings(await http.put<unknown>('/settings/logo', { data_uri: dataUri }));
}

export async function clearLogo(): Promise<OrganizationSettings> {
  return mapSettings(await http.del<unknown>('/settings/logo'));
}

export type ReportRowHeight = 'compact' | 'normal' | 'tall';
/** A saved row height is either a named preset or explicit points (16–64). */
export type ReportRowHeightValue = ReportRowHeight | number;

export const ROW_HEIGHT_POINTS: Record<ReportRowHeight, number> = { compact: 22, normal: 26, tall: 34 };
export const DEFAULT_ROW_HEIGHT_POINTS = 26;
export const MIN_ROW_HEIGHT_POINTS = 16;
export const MAX_ROW_HEIGHT_POINTS = 64;
export const MIN_FONT_SIZE = 7;
export const MAX_FONT_SIZE = 16;

/** The points behind a saved preset or explicit number. */
export function rowHeightPoints(value: ReportRowHeightValue | undefined): number {
  if (value === undefined) return DEFAULT_ROW_HEIGHT_POINTS;
  return typeof value === 'number' ? value : ROW_HEIGHT_POINTS[value];
}

/** Report Designer — column widths, row height and font size of each report, rows per page, totals and numbering. */
export interface ReportDesigner {
  rows_per_page: number;
  show_totals: boolean;
  row_numbers: boolean;
  /** columns chosen per report; a missing or empty list means "use the defaults" */
  columns: Record<string, string[]>;
  /** width of a column as a percent of the page, per report; a column that is not listed is sized automatically */
  widths: Record<string, Record<string, number>>;
  /** printed row height per report (preset or points); a missing report keeps its built-in height */
  row_heights: Record<string, ReportRowHeightValue>;
  /** table font size in points per report; a missing report keeps its built-in size */
  font_sizes: Record<string, number>;
  /** every column a report can offer, and the ones shown by default */
  catalog: Record<string, { columns: string[]; defaults: string[] }>;
  labels: Record<string, { ar: string; en: string }>;
  titles: Record<string, { ar: string; en: string }>;
}

export type ReportDesignerPatch =
  Partial<Pick<ReportDesigner, 'rows_per_page' | 'show_totals' | 'row_numbers' | 'columns' | 'widths'>>
  & {
    /** report → height (preset or points); null resets that report to its built-in height */
    row_heights?: Record<string, ReportRowHeightValue | null>;
    /** report → points; null resets that report to its built-in size */
    font_sizes?: Record<string, number | null>;
  };

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.map((v) => String(v)) : []);

const pairs = (raw: unknown): Record<string, { ar: string; en: string }> => {
  const out: Record<string, { ar: string; en: string }> = {};
  for (const [key, value] of Object.entries((raw ?? {}) as Record<string, unknown>)) {
    const v = (value ?? {}) as Record<string, unknown>;
    out[key] = { ar: String(v.ar ?? key), en: String(v.en ?? key) };
  }
  return out;
};

export function mapReportDesigner(raw: unknown): ReportDesigner {
  const value = (raw ?? {}) as Record<string, unknown>;
  const catalog: ReportDesigner['catalog'] = {};
  for (const [resource, entry] of Object.entries((value.catalog ?? {}) as Record<string, unknown>)) {
    const e = (entry ?? {}) as Record<string, unknown>;
    catalog[resource] = { columns: strings(e.columns), defaults: strings(e.defaults) };
  }
  const columns: Record<string, string[]> = {};
  for (const [resource, list] of Object.entries((value.columns ?? {}) as Record<string, unknown>)) {
    const keys = strings(list);
    if (keys.length > 0) columns[resource] = keys;
  }
  const widths: Record<string, Record<string, number>> = {};
  for (const [resource, map] of Object.entries((value.widths ?? {}) as Record<string, unknown>)) {
    const clean: Record<string, number> = {};
    for (const [key, width] of Object.entries((map ?? {}) as Record<string, unknown>)) {
      if (typeof width === 'number' && Number.isFinite(width)) clean[key] = width;
    }
    if (Object.keys(clean).length > 0) widths[resource] = clean;
  }
  const rowHeights: Record<string, ReportRowHeightValue> = {};
  for (const [resource, height] of Object.entries((value.row_heights ?? {}) as Record<string, unknown>)) {
    if (height === 'compact' || height === 'normal' || height === 'tall') rowHeights[resource] = height;
    else if (typeof height === 'number' && Number.isFinite(height) && height >= MIN_ROW_HEIGHT_POINTS && height <= MAX_ROW_HEIGHT_POINTS) {
      rowHeights[resource] = height;
    }
  }
  const fontSizes: Record<string, number> = {};
  for (const [resource, size] of Object.entries((value.font_sizes ?? {}) as Record<string, unknown>)) {
    if (typeof size === 'number' && Number.isInteger(size) && size >= 7 && size <= 16) fontSizes[resource] = size;
  }
  const rows = Number(value.rows_per_page ?? 0);
  return {
    rows_per_page: Number.isInteger(rows) && rows > 0 ? rows : 0,
    show_totals: value.show_totals !== false,
    row_numbers: value.row_numbers === true,
    columns,
    widths,
    row_heights: rowHeights,
    font_sizes: fontSizes,
    catalog,
    labels: pairs(value.labels),
    titles: pairs(value.titles),
  };
}

export async function getReportDesigner(): Promise<ReportDesigner> {
  return mapReportDesigner(await http.get<unknown>('/settings/report-designer'));
}

export async function updateReportDesigner(patch: ReportDesignerPatch): Promise<ReportDesigner> {
  return mapReportDesigner(await http.put<unknown>('/settings/report-designer', patch));
}

/** Signature slot labels saved per report (report resource → labels). */
export type ReportSignatureLabels = Record<string, string[]>;

function mapSignatureLabels(raw: unknown): ReportSignatureLabels {
  const out: ReportSignatureLabels = {};
  for (const [resource, value] of Object.entries((raw ?? {}) as Record<string, unknown>)) {
    const labels = strings(value).map((label) => label.trim()).filter(Boolean);
    if (labels.length > 0) out[resource] = labels;
  }
  return out;
}

export async function getReportSignatures(): Promise<ReportSignatureLabels> {
  return mapSignatureLabels(await http.get<unknown>('/settings/report-signatures'));
}

/** An empty list (or null) resets that report to its default signature strip. */
export async function updateReportSignatures(labels: Record<string, string[] | null>): Promise<ReportSignatureLabels> {
  return mapSignatureLabels(await http.put<unknown>('/settings/report-signatures', { labels }));
}

// ---------------------------------------------------------------------------
// Backups
// ---------------------------------------------------------------------------

export type BackupTarget = 'local' | 'cloud';
export type DatabaseMode = 'local' | 'cloud';

export interface BackupFileInfo {
  name: string;
  bytes: number;
  modified_at: string;
}

export interface BackupSettings {
  database: {
    mode: DatabaseMode;
    provider: string | null;
    server: string | null;
    version: string | null;
    reachable: boolean;
    checked_at: string | null;
  };
  capabilities: {
    serverless: boolean;
    platform: string;
    can_run: boolean;
    config_writable: boolean;
    config_path: string;
    scripts: { local: boolean; cloud: boolean };
    task_registered: boolean;
    task_daily: boolean;
    task_time: string | null;
  };
  local: {
    enabled: boolean;
    folder: string;
    keep: number;
    schedule: string;
    folder_exists: boolean;
    last_backup: BackupFileInfo | null;
    log_tail: string[];
  };
  cloud: {
    enabled: boolean;
    folder: string;
    keep: number;
    connection_configured: boolean;
    folder_exists: boolean;
    last_backup: BackupFileInfo | null;
    log_tail: string[];
  };
  running: BackupTarget | null;
}

export interface BackupSettingsPatch {
  local_enabled?: boolean;
  local_folder?: string;
  local_keep?: number;
  local_schedule?: string;
  cloud_enabled?: boolean;
  cloud_folder?: string;
  cloud_keep?: number;
}

export interface BackupRunResult {
  ok: boolean;
  target: BackupTarget;
  output: string;
  duration_ms: number;
}

function backupFile(raw: unknown): BackupFileInfo | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Record<string, unknown>;
  const name = typeof value.name === 'string' ? value.name : '';
  if (!name) return null;
  return {
    name,
    bytes: Number.isFinite(Number(value.bytes)) ? Number(value.bytes) : 0,
    modified_at: typeof value.modified_at === 'string' ? value.modified_at : '',
  };
}

function textList(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.map((item) => String(item)).filter(Boolean) : [];
}

export function mapBackupSettings(raw: unknown): BackupSettings {
  const value = (raw ?? {}) as Record<string, unknown>;
  const database = (value.database ?? {}) as Record<string, unknown>;
  const capabilities = (value.capabilities ?? {}) as Record<string, unknown>;
  const scripts = (capabilities.scripts ?? {}) as Record<string, unknown>;
  const local = (value.local ?? {}) as Record<string, unknown>;
  const cloud = (value.cloud ?? {}) as Record<string, unknown>;
  return {
    database: {
      mode: database.mode === 'cloud' ? 'cloud' : 'local',
      provider: typeof database.provider === 'string' ? database.provider : null,
      server: typeof database.server === 'string' ? database.server : null,
      version: typeof database.version === 'string' ? database.version : null,
      reachable: database.reachable === true,
      checked_at: typeof database.checked_at === 'string' ? database.checked_at : null,
    },
    capabilities: {
      serverless: capabilities.serverless === true,
      platform: String(capabilities.platform ?? ''),
      can_run: capabilities.can_run === true,
      config_writable: capabilities.config_writable === true,
      config_path: String(capabilities.config_path ?? ''),
      scripts: { local: scripts.local === true, cloud: scripts.cloud === true },
      task_registered: capabilities.task_registered === true,
      task_daily: capabilities.task_daily === true,
      task_time: typeof capabilities.task_time === 'string' && capabilities.task_time ? capabilities.task_time : null,
    },
    local: {
      enabled: local.enabled !== false,
      folder: String(local.folder ?? ''),
      keep: Number.isFinite(Number(local.keep)) ? Number(local.keep) : 14,
      schedule: typeof local.schedule === 'string' && local.schedule ? local.schedule : '13:30',
      folder_exists: local.folder_exists === true,
      last_backup: backupFile(local.last_backup),
      log_tail: textList(local.log_tail),
    },
    cloud: {
      enabled: cloud.enabled !== false,
      folder: String(cloud.folder ?? ''),
      keep: Number.isFinite(Number(cloud.keep)) ? Number(cloud.keep) : 10,
      connection_configured: cloud.connection_configured === true,
      folder_exists: cloud.folder_exists === true,
      last_backup: backupFile(cloud.last_backup),
      log_tail: textList(cloud.log_tail),
    },
    running: value.running === 'local' || value.running === 'cloud' ? value.running : null,
  };
}

export async function getBackupSettings(): Promise<BackupSettings> {
  return mapBackupSettings(await http.get<unknown>('/settings/backup'));
}

export async function updateBackupSettings(patch: BackupSettingsPatch): Promise<BackupSettings> {
  return mapBackupSettings(await http.put<unknown>('/settings/backup', patch));
}

/** A manual run can take minutes, so it uses a longer per-request timeout. */
export async function runBackup(target: BackupTarget): Promise<BackupRunResult> {
  const raw = await apiFetch<unknown>('/settings/backup/run', {
    method: 'POST',
    body: { target },
    timeoutMs: 21 * 60 * 1000,
  });
  const value = (raw ?? {}) as Record<string, unknown>;
  return {
    ok: value.ok === true,
    target: value.target === 'cloud' ? 'cloud' : 'local',
    output: String(value.output ?? ''),
    duration_ms: Number(value.duration_ms ?? 0),
  };
}
