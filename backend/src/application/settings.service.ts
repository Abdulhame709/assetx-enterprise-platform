/**
 * SettingsService — organization-wide settings kept in the key/value `settings` table:
 * official name, logo (PNG/JPEG), and report defaults. Everything here is read by the
 * report generators and the web shell, so a change applies across the whole system.
 */
import { Inject, Injectable, Optional } from '@nestjs/common';
import { DatabasePort } from '../core/ports/database.port';
import { DATABASE_PORT } from '../core/ports/tokens';
import { DomainError } from '../common/http/domain-error';
import { ExportResource } from '../core/entities/export.entity';
import { REPORT_CATALOG, ReportCatalogEntry, isDesignableResource } from '../core/constants/report-catalog';
import { COLUMN_LABELS, ReportLang, RESOURCE_TITLES } from '../core/constants/export-labels';
import { BackupRunnerService, BackupRunResult } from './backup-runner.service';
import {
  BackupFileInfo,
  BackupSettingsPatch,
  BackupTarget,
  CloudBackupSettings,
  DatabaseMode,
  DEFAULT_CLOUD_KEEP,
  DEFAULT_LOCAL_KEEP,
  LocalBackupSettings,
  canRunBackupScripts,
  cloudConnectionConfigured,
  defaultBackupConfigPath,
  defaultBackupFolder,
  detectDatabase,
  isServerless,
  parseBackupFolder,
  parseEnabled,
  parseKeep,
  parseSchedule,
  readBackupFolder,
  scriptExists,
  storedKeep,
  storedSchedule,
  writeHostBackupConfig,
} from './backup-settings';

export const SETTING_KEYS = {
  name: 'organization_name',
  logo: 'organization_logo',
  signatures: 'report_signatures',
  signatureLabels: 'report_signature_labels',
  orientation: 'report_orientation',
  designer: 'report_designer',
  backupLocalEnabled: 'backup_local_enabled',
  backupLocalFolder: 'backup_local_folder',
  backupLocalKeep: 'backup_local_keep',
  backupLocalSchedule: 'backup_local_schedule',
  backupCloudEnabled: 'backup_cloud_enabled',
  backupCloudFolder: 'backup_cloud_folder',
  backupCloudKeep: 'backup_cloud_keep',
} as const;

const BACKUP_SETTING_KEYS: string[] = [
  SETTING_KEYS.backupLocalEnabled,
  SETTING_KEYS.backupLocalFolder,
  SETTING_KEYS.backupLocalKeep,
  SETTING_KEYS.backupLocalSchedule,
  SETTING_KEYS.backupCloudEnabled,
  SETTING_KEYS.backupCloudFolder,
  SETTING_KEYS.backupCloudKeep,
];

export interface BackupSettingsView {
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
    platform: NodeJS.Platform;
    can_run: boolean;
    config_writable: boolean;
    config_path: string;
    scripts: { local: boolean; cloud: boolean };
    task_registered: boolean;
    /** True only for a daily trigger; a legacy weekly task cannot be retimed by /Change. */
    task_daily: boolean;
    task_time: string | null;
  };
  local: LocalBackupSettings & {
    folder_exists: boolean;
    last_backup: BackupFileInfo | null;
    log_tail: string[];
  };
  cloud: CloudBackupSettings & {
    connection_configured: boolean;
    folder_exists: boolean;
    last_backup: BackupFileInfo | null;
    log_tail: string[];
  };
  running: BackupTarget | null;
}

export type ReportOrientation = 'auto' | 'portrait' | 'landscape';
const ORIENTATIONS: ReportOrientation[] = ['auto', 'portrait', 'landscape'];
const MAX_NAME = 120;
export const MAX_LOGO_BYTES = 300 * 1024;

/** Signature strip labels, per report. A missing report keeps the generator defaults. */
export type ReportSignatureLabels = Partial<Record<ExportResource, string[]>>;
export const MAX_SIGNATURE_SLOTS = 5;
export const MIN_SIGNATURE_LABEL = 1;
export const MAX_SIGNATURE_LABEL = 40;

export interface OrganizationSettings {
  organization_name: string;
  logo: string | null;
  report_signatures: boolean;
  report_orientation: ReportOrientation;
}

export type ReportRowHeight = 'compact' | 'normal' | 'tall';
/** A row height is either a named preset or an explicit height in points (16–64). */
export type ReportRowHeightValue = ReportRowHeight | number;

/** Row height options, in points, shared by the PDF and Excel generators. */
export const REPORT_ROW_HEIGHT_POINTS: Record<ReportRowHeight, number> = { compact: 22, normal: 26, tall: 34 };
export const MIN_ROW_HEIGHT_POINTS = 16;
export const MAX_ROW_HEIGHT_POINTS = 64;
export const MIN_FONT_SIZE = 7;
export const MAX_FONT_SIZE = 16;
/** The generators' own default when a report has no saved font size. */
export const DEFAULT_FONT_SIZE = 9;

/** Report Designer — how every printed report looks (page size, totals, which columns, row height, font size). */
export interface ReportDesignerSettings {
  /** 0 = automatic (fill the page); otherwise a page break after this many rows (PDF) */
  rows_per_page: number;
  show_totals: boolean;
  row_numbers: boolean;
  /** chosen columns per report, in print order; a missing report uses its defaults */
  columns: Partial<Record<ExportResource, string[]>>;
  /** per report: column key → share of the table width in percent; a column not listed is sized automatically */
  widths: Partial<Record<ExportResource, Record<string, number>>>;
  /** per report: printed row height (preset or points); a missing report keeps the generator default */
  row_heights: Partial<Record<ExportResource, ReportRowHeightValue>>;
  /** per report: table font size in points (7–16); a missing report keeps the generator default */
  font_sizes: Partial<Record<ExportResource, number>>;
}

export interface ReportDesignerPatch {
  rows_per_page?: unknown;
  show_totals?: unknown;
  row_numbers?: unknown;
  /** report → column list; an empty list resets that report to its defaults */
  columns?: unknown;
  /** report → { column: percent }; the map replaces that report's widths, an empty map resets it to automatic */
  widths?: unknown;
  /** report → compact|normal|tall or points (16–64); a null value clears that report's row height */
  row_heights?: unknown;
  /** report → 7–16; a null value clears that report's font size */
  font_sizes?: unknown;
}

/** What the designer screen needs besides the saved values. */
export interface ReportDesignerView extends ReportDesignerSettings {
  catalog: Partial<Record<ExportResource, ReportCatalogEntry>>;
  labels: Record<string, Record<ReportLang, string>>;
  titles: Partial<Record<ExportResource, Record<ReportLang, string>>>;
}

export const DEFAULT_DESIGNER: ReportDesignerSettings = {
  rows_per_page: 0, show_totals: true, row_numbers: false, columns: {}, widths: {}, row_heights: {}, font_sizes: {},
};
export const MIN_COLUMN_WIDTH = 3;
export const MAX_COLUMN_WIDTH = 60;

function isColumnWidth(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= MIN_COLUMN_WIDTH && value <= MAX_COLUMN_WIDTH;
}

export function isReportRowHeight(value: unknown): value is ReportRowHeightValue {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value >= MIN_ROW_HEIGHT_POINTS && value <= MAX_ROW_HEIGHT_POINTS;
  }
  return value === 'compact' || value === 'normal' || value === 'tall';
}

/** The row height in points behind a saved preset or an explicit number. */
export function rowHeightPoints(value: ReportRowHeightValue): number {
  return typeof value === 'number' ? value : REPORT_ROW_HEIGHT_POINTS[value];
}

export function isFontSize(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= MIN_FONT_SIZE && value <= MAX_FONT_SIZE;
}
export const MIN_ROWS_PER_PAGE = 5;
export const MAX_ROWS_PER_PAGE = 100;

export interface OrganizationSettingsPatch {
  organization_name?: string;
  report_signatures?: boolean;
  report_orientation?: string;
}

/** Returns the image bytes when `value` is a PNG/JPEG data URI (or raw base64) of an allowed size. */
export function decodeLogo(value: string): { bytes: Buffer; mime: 'image/png' | 'image/jpeg' } | null {
  const base64 = value.replace(/^data:image\/(png|jpe?g);base64,/i, '').trim();
  if (!base64 || !/^[A-Za-z0-9+/=\s]+$/.test(base64)) return null;
  const bytes = Buffer.from(base64, 'base64');
  if (bytes.length === 0 || bytes.length > MAX_LOGO_BYTES) return null;
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return { bytes, mime: 'image/png' };
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return { bytes, mime: 'image/jpeg' };
  return null;
}

@Injectable()
export class SettingsService {
  constructor(
    @Inject(DATABASE_PORT) private readonly db: DatabasePort,
    @Optional() private readonly backupRunner?: BackupRunnerService,
  ) {}

  async get(tenantId: string): Promise<OrganizationSettings> {
    const { rows } = await this.db.queryAsTenant<{ setting_key: string; setting_value: string | null }>(
      tenantId,
      `SELECT setting_key, setting_value FROM settings WHERE tenant_id = $1 AND setting_key = ANY($2::text[])`,
      [tenantId, Object.values(SETTING_KEYS)],
    );
    const map = new Map(rows.map((r) => [r.setting_key, r.setting_value ?? '']));
    let name = (map.get(SETTING_KEYS.name) ?? '').trim();
    if (!name) {
      const tenant = await this.db.query<{ name: string }>(`SELECT name FROM tenants WHERE id = $1 LIMIT 1`, [tenantId]);
      name = tenant.rows[0]?.name ?? '';
    }
    const logoRaw = map.get(SETTING_KEYS.logo) ?? '';
    const orientation = map.get(SETTING_KEYS.orientation) as ReportOrientation;
    return {
      organization_name: name,
      logo: logoRaw && decodeLogo(logoRaw) ? this.toDataUri(logoRaw) : null,
      report_signatures: (map.get(SETTING_KEYS.signatures) ?? 'true') === 'true',
      report_orientation: ORIENTATIONS.includes(orientation) ? orientation : 'auto',
    };
  }

  async update(tenantId: string, patch: OrganizationSettingsPatch): Promise<OrganizationSettings> {
    const entries: [string, string][] = [];
    if (patch.organization_name !== undefined) {
      const name = String(patch.organization_name).trim();
      if (name.length < 2 || name.length > MAX_NAME) throw new DomainError('ORGANIZATION_NAME_INVALID');
      entries.push([SETTING_KEYS.name, name]);
    }
    if (patch.report_signatures !== undefined) {
      if (typeof patch.report_signatures !== 'boolean') throw new DomainError('SETTING_VALUE_INVALID');
      entries.push([SETTING_KEYS.signatures, String(patch.report_signatures)]);
    }
    if (patch.report_orientation !== undefined) {
      if (!ORIENTATIONS.includes(patch.report_orientation as ReportOrientation)) throw new DomainError('SETTING_VALUE_INVALID');
      entries.push([SETTING_KEYS.orientation, patch.report_orientation]);
    }
    for (const [key, value] of entries) await this.upsert(tenantId, key, value);
    return this.get(tenantId);
  }

  /** Backup settings plus the live status of the host folder and the database. */
  async getBackup(tenantId: string): Promise<BackupSettingsView> {
    const values = await this.readBackupValues(tenantId);
    const env = process.env;
    const database = detectDatabase(env);
    const serverless = isServerless(env);
    const configPath = defaultBackupConfigPath(env);
    const [localStatus, cloudStatus, localScript, cloudScript, task, server] = await Promise.all([
      readBackupFolder('local', values.local.folder, configPath),
      readBackupFolder('cloud', values.cloud.folder, configPath),
      scriptExists('local'),
      scriptExists('cloud'),
      this.backupRunner ? this.backupRunner.taskStatus() : Promise.resolve(null),
      this.databaseServerInfo(),
    ]);
    return {
      database: { mode: database.mode, provider: database.provider, ...server },
      capabilities: {
        serverless,
        platform: process.platform,
        can_run: canRunBackupScripts(env),
        config_writable: !serverless,
        config_path: configPath,
        scripts: { local: localScript, cloud: cloudScript },
        task_registered: task !== null,
        task_daily: task?.daily === true,
        task_time: task?.start_time ?? null,
      },
      local: {
        ...values.local,
        folder_exists: localStatus.exists,
        last_backup: localStatus.last_backup,
        log_tail: localStatus.log_tail,
      },
      cloud: {
        ...values.cloud,
        connection_configured: cloudConnectionConfigured(database, env),
        folder_exists: cloudStatus.exists,
        last_backup: cloudStatus.last_backup,
        log_tail: cloudStatus.log_tail,
      },
      running: this.backupRunner?.isRunning() ?? null,
    };
  }

  /** Save backup settings and mirror them to the host config read by the scripts. */
  async updateBackup(tenantId: string, patch: BackupSettingsPatch): Promise<BackupSettingsView> {
    const current = await this.readBackupValues(tenantId);
    const local: LocalBackupSettings = { ...current.local };
    const cloud: CloudBackupSettings = { ...current.cloud };

    if (patch.local_enabled !== undefined) local.enabled = parseEnabled(patch.local_enabled);
    if (patch.local_folder !== undefined) local.folder = parseBackupFolder(patch.local_folder);
    if (patch.local_keep !== undefined) local.keep = parseKeep(patch.local_keep);
    if (patch.local_schedule !== undefined) local.schedule = parseSchedule(patch.local_schedule);
    if (patch.cloud_enabled !== undefined) cloud.enabled = parseEnabled(patch.cloud_enabled);
    if (patch.cloud_folder !== undefined) cloud.folder = parseBackupFolder(patch.cloud_folder);
    if (patch.cloud_keep !== undefined) cloud.keep = parseKeep(patch.cloud_keep);

    const env = process.env;
    // Serverless hosts (Vercel) have no folder to write; the settings remain informational there.
    if (!isServerless(env)) {
      await writeHostBackupConfig(defaultBackupConfigPath(env), { version: 1, local, cloud });
      if (this.backupRunner && local.schedule !== current.local.schedule) {
        await this.backupRunner.syncSchedule(local.schedule);
      }
    }

    const entries: [string, string][] = [
      [SETTING_KEYS.backupLocalEnabled, String(local.enabled)],
      [SETTING_KEYS.backupLocalFolder, local.folder],
      [SETTING_KEYS.backupLocalKeep, String(local.keep)],
      [SETTING_KEYS.backupLocalSchedule, local.schedule],
      [SETTING_KEYS.backupCloudEnabled, String(cloud.enabled)],
      [SETTING_KEYS.backupCloudFolder, cloud.folder],
      [SETTING_KEYS.backupCloudKeep, String(cloud.keep)],
    ];
    for (const [key, value] of entries) await this.upsert(tenantId, key, value);
    return this.getBackup(tenantId);
  }

  /** Run a manual backup on the self-hosted backend. Serverless hosts reject it. */
  async runBackup(tenantId: string, target: BackupTarget): Promise<BackupRunResult> {
    if (!this.backupRunner) throw new DomainError('BACKUP_NOT_AVAILABLE');
    const values = await this.readBackupValues(tenantId);
    const env = process.env;
    const database = detectDatabase(env);
    if (target === 'cloud' && !cloudConnectionConfigured(database, env)) {
      throw new DomainError('BACKUP_CLOUD_NOT_CONFIGURED');
    }
    const configPath = defaultBackupConfigPath(env);
    // The script must read exactly the values shown on the screen.
    await writeHostBackupConfig(configPath, { version: 1, local: values.local, cloud: values.cloud });
    return this.backupRunner.run(target, {
      folder: target === 'local' ? values.local.folder : values.cloud.folder,
      keep: target === 'local' ? values.local.keep : values.cloud.keep,
      configPath,
      databaseUrl: target === 'cloud' && database.mode === 'cloud' ? env.DATABASE_URL : undefined,
    });
  }

  private async readBackupValues(tenantId: string): Promise<{ local: LocalBackupSettings; cloud: CloudBackupSettings }> {
    const { rows } = await this.db.queryAsTenant<{ setting_key: string; setting_value: string | null }>(
      tenantId,
      `SELECT setting_key, setting_value FROM settings WHERE tenant_id = $1 AND setting_key = ANY($2::text[])`,
      [tenantId, BACKUP_SETTING_KEYS],
    );
    const map = new Map(rows.map((row) => [row.setting_key, row.setting_value ?? '']));
    return {
      local: {
        enabled: (map.get(SETTING_KEYS.backupLocalEnabled) ?? 'true') !== 'false',
        folder: this.storedFolder(map.get(SETTING_KEYS.backupLocalFolder), 'local'),
        keep: storedKeep(map.get(SETTING_KEYS.backupLocalKeep), DEFAULT_LOCAL_KEEP),
        schedule: storedSchedule(map.get(SETTING_KEYS.backupLocalSchedule)),
      },
      cloud: {
        enabled: (map.get(SETTING_KEYS.backupCloudEnabled) ?? 'true') !== 'false',
        folder: this.storedFolder(map.get(SETTING_KEYS.backupCloudFolder), 'cloud'),
        keep: storedKeep(map.get(SETTING_KEYS.backupCloudKeep), DEFAULT_CLOUD_KEEP),
      },
    };
  }

  private storedFolder(value: string | undefined, target: BackupTarget): string {
    if (!value?.trim()) return defaultBackupFolder(target);
    try {
      return parseBackupFolder(value);
    } catch {
      return defaultBackupFolder(target);
    }
  }

  private async databaseServerInfo(): Promise<{
    server: string | null;
    version: string | null;
    reachable: boolean;
    checked_at: string | null;
  }> {
    try {
      const { rows } = await this.db.query<{ database: string; version: string }>(
        `SELECT current_database() AS database, version() AS version`,
      );
      const row = rows[0];
      return {
        server: row?.database ?? null,
        version: row?.version ? row.version.slice(0, 160) : null,
        reachable: true,
        checked_at: new Date().toISOString(),
      };
    } catch {
      return { server: null, version: null, reachable: false, checked_at: null };
    }
  }

  async setLogo(tenantId: string, dataUri: unknown): Promise<OrganizationSettings> {
    if (typeof dataUri !== 'string') throw new DomainError('LOGO_INVALID');
    const decoded = decodeLogo(dataUri);
    if (!decoded) throw new DomainError('LOGO_INVALID', { max_kb: MAX_LOGO_BYTES / 1024 });
    await this.upsert(tenantId, SETTING_KEYS.logo, `data:${decoded.mime};base64,${decoded.bytes.toString('base64')}`);
    return this.get(tenantId);
  }

  async clearLogo(tenantId: string): Promise<OrganizationSettings> {
    await this.upsert(tenantId, SETTING_KEYS.logo, '');
    return this.get(tenantId);
  }

  /** Saved signature labels per report (report → slot labels). */
  async getSignatureLabels(tenantId: string): Promise<ReportSignatureLabels> {
    const { rows } = await this.db.queryAsTenant<{ setting_value: string | null }>(
      tenantId,
      `SELECT setting_value FROM settings WHERE tenant_id = $1 AND setting_key = $2`,
      [tenantId, SETTING_KEYS.signatureLabels],
    );
    let parsed: Record<string, unknown> = {};
    try {
      const value = JSON.parse(rows[0]?.setting_value || '{}');
      if (value && typeof value === 'object' && !Array.isArray(value)) parsed = value as Record<string, unknown>;
    } catch {
      return {};
    }
    const labels: ReportSignatureLabels = {};
    for (const [resource, value] of Object.entries(parsed)) {
      if (!isDesignableResource(resource) || !Array.isArray(value)) continue;
      const clean = value
        .filter((item): item is string => typeof item === 'string')
        .map((item) => item.trim())
        .filter((item) => item.length >= MIN_SIGNATURE_LABEL && item.length <= MAX_SIGNATURE_LABEL)
        .slice(0, MAX_SIGNATURE_SLOTS);
      if (clean.length > 0) labels[resource] = clean;
    }
    return labels;
  }

  /**
   * Replace the signature labels of the reports named in `patch`. An empty list
   * (or null) resets that report to the generator's default strip.
   */
  async updateSignatureLabels(tenantId: string, patch: unknown): Promise<ReportSignatureLabels> {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
      throw new DomainError('SETTING_VALUE_INVALID', { field: 'signature_labels' });
    }
    const next = await this.getSignatureLabels(tenantId);
    for (const [resource, value] of Object.entries(patch as Record<string, unknown>)) {
      if (!isDesignableResource(resource)) throw new DomainError('SETTING_VALUE_INVALID', { field: 'signature_labels', resource });
      if (value === null || value === undefined) { delete next[resource]; continue; }
      if (!Array.isArray(value)) throw new DomainError('SETTING_VALUE_INVALID', { field: 'signature_labels', resource });
      const labels = value.map((item) => (typeof item === 'string' ? item.trim() : '')).filter(Boolean);
      if (labels.length === 0) { delete next[resource]; continue; }
      if (labels.length > MAX_SIGNATURE_SLOTS) {
        throw new DomainError('SETTING_VALUE_INVALID', { field: 'signature_labels', resource, max: MAX_SIGNATURE_SLOTS });
      }
      if (labels.some((item) => item.length > MAX_SIGNATURE_LABEL)) {
        throw new DomainError('SETTING_VALUE_INVALID', { field: 'signature_labels', resource, max_length: MAX_SIGNATURE_LABEL });
      }
      next[resource] = labels;
    }
    await this.upsert(tenantId, SETTING_KEYS.signatureLabels, JSON.stringify(next));
    return next;
  }

  /** Saved designer settings, sanitised: a corrupt or outdated value falls back to the defaults. */
  async getDesigner(tenantId: string): Promise<ReportDesignerSettings> {
    const { rows } = await this.db.queryAsTenant<{ setting_value: string | null }>(
      tenantId,
      `SELECT setting_value FROM settings WHERE tenant_id = $1 AND setting_key = $2`,
      [tenantId, SETTING_KEYS.designer],
    );
    let parsed: Record<string, unknown> = {};
    try {
      const value = JSON.parse(rows[0]?.setting_value || '{}');
      if (value && typeof value === 'object' && !Array.isArray(value)) parsed = value as Record<string, unknown>;
    } catch {
      parsed = {};
    }
    const rowsPerPage = Number(parsed.rows_per_page);
    const columns: ReportDesignerSettings['columns'] = {};
    const savedColumns = parsed.columns && typeof parsed.columns === 'object' ? parsed.columns as Record<string, unknown> : {};
    for (const [resource, list] of Object.entries(savedColumns)) {
      if (!isDesignableResource(resource) || !Array.isArray(list)) continue;
      const valid = list.filter((key): key is string => typeof key === 'string' && REPORT_CATALOG[resource]!.columns.includes(key));
      if (valid.length > 0) columns[resource] = [...new Set(valid)];
    }
    const widths: ReportDesignerSettings['widths'] = {};
    const savedWidths = parsed.widths && typeof parsed.widths === 'object' ? parsed.widths as Record<string, unknown> : {};
    for (const [resource, map] of Object.entries(savedWidths)) {
      if (!isDesignableResource(resource) || !map || typeof map !== 'object' || Array.isArray(map)) continue;
      const valid: Record<string, number> = {};
      for (const [key, value] of Object.entries(map as Record<string, unknown>)) {
        if (REPORT_CATALOG[resource]!.columns.includes(key) && isColumnWidth(value)) valid[key] = value;
      }
      if (Object.keys(valid).length > 0) widths[resource] = valid;
    }
    const rowHeights: ReportDesignerSettings['row_heights'] = {};
    const savedHeights = parsed.row_heights && typeof parsed.row_heights === 'object' ? parsed.row_heights as Record<string, unknown> : {};
    for (const [resource, value] of Object.entries(savedHeights)) {
      if (isDesignableResource(resource) && isReportRowHeight(value)) rowHeights[resource] = value;
    }
    const fontSizes: ReportDesignerSettings['font_sizes'] = {};
    const savedSizes = parsed.font_sizes && typeof parsed.font_sizes === 'object' ? parsed.font_sizes as Record<string, unknown> : {};
    for (const [resource, value] of Object.entries(savedSizes)) {
      if (isDesignableResource(resource) && isFontSize(value)) fontSizes[resource] = value;
    }
    return {
      rows_per_page: Number.isInteger(rowsPerPage) && rowsPerPage >= MIN_ROWS_PER_PAGE && rowsPerPage <= MAX_ROWS_PER_PAGE ? rowsPerPage : 0,
      show_totals: parsed.show_totals !== false,
      row_numbers: parsed.row_numbers === true,
      columns,
      widths,
      row_heights: rowHeights,
      font_sizes: fontSizes,
    };
  }

  async getDesignerView(tenantId: string): Promise<ReportDesignerView> {
    const saved = await this.getDesigner(tenantId);
    const keys = new Set(Object.values(REPORT_CATALOG).flatMap((entry) => entry?.columns ?? []));
    const labels: ReportDesignerView['labels'] = {};
    for (const key of keys) if (COLUMN_LABELS[key]) labels[key] = COLUMN_LABELS[key];
    const titles: ReportDesignerView['titles'] = {};
    for (const resource of Object.keys(REPORT_CATALOG) as ExportResource[]) titles[resource] = RESOURCE_TITLES[resource];
    return { ...saved, catalog: REPORT_CATALOG, labels, titles };
  }

  async updateDesigner(tenantId: string, patch: ReportDesignerPatch): Promise<ReportDesignerView> {
    const next = await this.getDesigner(tenantId);
    if (patch.rows_per_page !== undefined) {
      const n = patch.rows_per_page;
      const ok = typeof n === 'number' && Number.isInteger(n) && (n === 0 || (n >= MIN_ROWS_PER_PAGE && n <= MAX_ROWS_PER_PAGE));
      if (!ok) throw new DomainError('SETTING_VALUE_INVALID', { field: 'rows_per_page', min: MIN_ROWS_PER_PAGE, max: MAX_ROWS_PER_PAGE });
      next.rows_per_page = n as number;
    }
    if (patch.show_totals !== undefined) {
      if (typeof patch.show_totals !== 'boolean') throw new DomainError('SETTING_VALUE_INVALID', { field: 'show_totals' });
      next.show_totals = patch.show_totals;
    }
    if (patch.row_numbers !== undefined) {
      if (typeof patch.row_numbers !== 'boolean') throw new DomainError('SETTING_VALUE_INVALID', { field: 'row_numbers' });
      next.row_numbers = patch.row_numbers;
    }
    if (patch.columns !== undefined) {
      if (!patch.columns || typeof patch.columns !== 'object' || Array.isArray(patch.columns)) {
        throw new DomainError('SETTING_VALUE_INVALID', { field: 'columns' });
      }
      for (const [resource, list] of Object.entries(patch.columns as Record<string, unknown>)) {
        if (!isDesignableResource(resource) || !Array.isArray(list)) throw new DomainError('SETTING_VALUE_INVALID', { field: 'columns', resource });
        const allowed = REPORT_CATALOG[resource]!.columns;
        const keys = list.map((key) => String(key));
        if (keys.some((key) => !allowed.includes(key)) || new Set(keys).size !== keys.length) {
          throw new DomainError('SETTING_VALUE_INVALID', { field: 'columns', resource });
        }
        if (keys.length === 0) delete next.columns[resource];
        else next.columns[resource] = keys;
      }
    }
    if (patch.widths !== undefined) {
      if (!patch.widths || typeof patch.widths !== 'object' || Array.isArray(patch.widths)) {
        throw new DomainError('SETTING_VALUE_INVALID', { field: 'widths' });
      }
      for (const [resource, map] of Object.entries(patch.widths as Record<string, unknown>)) {
        if (!isDesignableResource(resource) || !map || typeof map !== 'object' || Array.isArray(map)) {
          throw new DomainError('SETTING_VALUE_INVALID', { field: 'widths', resource });
        }
        const allowed = REPORT_CATALOG[resource]!.columns;
        const clean: Record<string, number> = {};
        for (const [key, value] of Object.entries(map as Record<string, unknown>)) {
          if (!allowed.includes(key)) throw new DomainError('SETTING_VALUE_INVALID', { field: 'widths', resource, column: key });
          // blank / null = automatic for that column
          if (value === null || value === '') continue;
          if (!isColumnWidth(value)) {
            throw new DomainError('SETTING_VALUE_INVALID', { field: 'widths', resource, column: key, min: MIN_COLUMN_WIDTH, max: MAX_COLUMN_WIDTH });
          }
          clean[key] = value;
        }
        if (Object.keys(clean).length === 0) delete next.widths[resource];
        else next.widths[resource] = clean;
      }
    }
    if (patch.row_heights !== undefined) {
      if (!patch.row_heights || typeof patch.row_heights !== 'object' || Array.isArray(patch.row_heights)) {
        throw new DomainError('SETTING_VALUE_INVALID', { field: 'row_heights' });
      }
      for (const [resource, value] of Object.entries(patch.row_heights as Record<string, unknown>)) {
        if (!isDesignableResource(resource)) throw new DomainError('SETTING_VALUE_INVALID', { field: 'row_heights', resource });
        // null / "" = back to the generator's automatic row height
        if (value === null || value === '') { delete next.row_heights[resource]; continue; }
        if (!isReportRowHeight(value)) {
          throw new DomainError('SETTING_VALUE_INVALID', {
            field: 'row_heights', resource, values: 'compact|normal|tall', min: MIN_ROW_HEIGHT_POINTS, max: MAX_ROW_HEIGHT_POINTS,
          });
        }
        next.row_heights[resource] = value;
      }
    }
    if (patch.font_sizes !== undefined) {
      if (!patch.font_sizes || typeof patch.font_sizes !== 'object' || Array.isArray(patch.font_sizes)) {
        throw new DomainError('SETTING_VALUE_INVALID', { field: 'font_sizes' });
      }
      for (const [resource, value] of Object.entries(patch.font_sizes as Record<string, unknown>)) {
        if (!isDesignableResource(resource)) throw new DomainError('SETTING_VALUE_INVALID', { field: 'font_sizes', resource });
        // null / "" = back to the generator's automatic font size
        if (value === null || value === '') { delete next.font_sizes[resource]; continue; }
        if (!isFontSize(value)) {
          throw new DomainError('SETTING_VALUE_INVALID', { field: 'font_sizes', resource, min: MIN_FONT_SIZE, max: MAX_FONT_SIZE });
        }
        next.font_sizes[resource] = value;
      }
    }
    await this.upsert(tenantId, SETTING_KEYS.designer, JSON.stringify(next));
    return this.getDesignerView(tenantId);
  }

  private toDataUri(stored: string): string {
    const decoded = decodeLogo(stored);
    return decoded ? `data:${decoded.mime};base64,${decoded.bytes.toString('base64')}` : '';
  }

  private async upsert(tenantId: string, key: string, value: string): Promise<void> {
    await this.db.queryAsTenant(
      tenantId,
      `INSERT INTO settings (tenant_id, setting_key, setting_value) VALUES ($1, $2, $3)
       ON CONFLICT (tenant_id, setting_key) DO UPDATE SET setting_value = EXCLUDED.setting_value`,
      [tenantId, key, value],
    );
  }
}
