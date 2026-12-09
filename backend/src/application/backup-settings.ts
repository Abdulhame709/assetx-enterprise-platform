/**
 * Backup settings — defaults, validation and host detection for local database
 * dumps and the managed cloud database. Kept apart from SettingsService so the
 * rules can be unit-tested without a database or the file system.
 *
 * A "local" backup is written by scripts/db-backup.ps1 on the server computer.
 * A "cloud" backup is written by scripts/backup-neon.ps1 from the operations
 * machine. The cloud web app (Vercel) cannot write a local folder, so it only
 * displays the settings and the provider status.
 */
import { existsSync } from 'node:fs';
import { access, mkdir, readdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { homedir, platform as osPlatform } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { DomainError } from '../common/http/domain-error';

export type DatabaseMode = 'local' | 'cloud';
export type BackupTarget = 'local' | 'cloud';

export interface LocalBackupSettings {
  enabled: boolean;
  folder: string;
  keep: number;
  schedule: string;
}

export interface CloudBackupSettings {
  enabled: boolean;
  folder: string;
  keep: number;
}

export interface BackupSettingsPatch {
  local_enabled?: unknown;
  local_folder?: unknown;
  local_keep?: unknown;
  local_schedule?: unknown;
  cloud_enabled?: unknown;
  cloud_folder?: unknown;
  cloud_keep?: unknown;
}

export interface BackupFileInfo {
  name: string;
  bytes: number;
  modified_at: string;
}

export interface BackupFolderStatus {
  exists: boolean;
  last_backup: BackupFileInfo | null;
  log_tail: string[];
}

export interface HostBackupConfig {
  version: 1;
  local: LocalBackupSettings;
  cloud: CloudBackupSettings;
}

/** The parts of the Windows task the screen needs: is it daily, and at what time. */
export interface ScheduledTaskInfo {
  daily: boolean;
  start_time: string | null;
}

/** Parse the XML printed by `schtasks /Query /XML` (daily vs weekly, first start time). */
export function parseTaskSchedule(xml: string): ScheduledTaskInfo | null {
  if (!/<Task[\s>]/i.test(xml)) return null;
  const daily = /<ScheduleByDay>/.test(xml);
  const boundary = /<StartBoundary>([^<]+)<\/StartBoundary>/i.exec(xml)?.[1] ?? '';
  const time = /T(\d{2}):(\d{2})/.exec(boundary);
  return { daily, start_time: time ? `${time[1]}:${time[2]}` : null };
}

export const BACKUP_LIMITS = { minKeep: 1, maxKeep: 365, maxFolderLength: 260 } as const;
export const DEFAULT_LOCAL_KEEP = 14;
export const DEFAULT_CLOUD_KEEP = 10;
export const DEFAULT_SCHEDULE = '13:30';
export const BACKUP_TASK_NAME = 'AssetX-DB-Backup';
export const SCHEDULE_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

const LOCAL_PATTERN = /^assetx-\d{8}\.dump$/;
const CLOUD_PATTERN = /^assetx-neon-[\w.-]+\.dump$/;

/** The repository root, from backend/src/application (or backend/dist/application). */
export function repoRoot(): string {
  return resolve(__dirname, '../../..');
}

/** Where the host config file is written; scripts read the same default. */
export function defaultBackupConfigPath(env: NodeJS.ProcessEnv = process.env): string {
  return env.ASSETX_BACKUP_CONFIG?.trim() || join(homedir(), '.assetx', 'backup.json');
}

/** The Neon connection file used by scripts/backup-neon.ps1. */
export function neonUrlFile(env: NodeJS.ProcessEnv = process.env): string {
  return env.ASSETX_NEON_URL_FILE?.trim() || join(homedir(), '.assetx', 'neon-url.txt');
}

/** Default folder per target; matches the PowerShell scripts' own defaults. */
export function defaultBackupFolder(target: BackupTarget): string {
  const base = osPlatform() === 'win32' ? join(homedir(), 'Documents') : homedir();
  return join(base, 'assetx-backups', target === 'local' ? 'daily' : 'neon');
}

/** Vercel and other function runtimes have no persistent host folder. */
export function isServerless(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.VERCEL || env.NETLIFY || env.AWS_LAMBDA_FUNCTION_NAME || env.FUNCTIONS_WORKER_RUNTIME);
}

/** Whether the running backend is allowed to execute the Windows backup scripts. */
export function canRunBackupScripts(env: NodeJS.ProcessEnv = process.env): boolean {
  return !isServerless(env) && osPlatform() === 'win32';
}

/** Detect the database behind DATABASE_URL (PGlite / localhost counts as local). */
export function detectDatabase(env: NodeJS.ProcessEnv = process.env): {
  mode: DatabaseMode;
  provider: string | null;
  host: string;
} {
  let host = '';
  try {
    host = env.DATABASE_URL?.trim() ? new URL(env.DATABASE_URL.trim()).hostname : '';
  } catch {
    // A malformed URL is treated as "no host": the mode stays local.
  }
  const enforced = env.ASSETX_BACKUP_MODE === 'local' || env.ASSETX_BACKUP_MODE === 'cloud' ? env.ASSETX_BACKUP_MODE : null;
  const localHosts = new Set(['localhost', '127.0.0.1', '::1', 'host.docker.internal']);
  const mode: DatabaseMode = enforced ?? (host && !localHosts.has(host) ? 'cloud' : 'local');
  const provider = /(^|\.)neon\.tech$/i.test(host)
    ? 'neon'
    : /(^|\.)supabase\.(co|com)$/i.test(host)
      ? 'supabase'
      : mode === 'cloud'
        ? 'postgresql'
        : null;
  return { mode, provider, host };
}

/** A full path on Windows, a UNC share, or a POSIX absolute path. */
export function parseBackupFolder(value: unknown): string {
  if (typeof value !== 'string') throw new DomainError('BACKUP_FOLDER_INVALID');
  const folder = value.trim();
  if (folder.length === 0 || folder.length > BACKUP_LIMITS.maxFolderLength) {
    throw new DomainError('BACKUP_FOLDER_INVALID', { max_length: BACKUP_LIMITS.maxFolderLength });
  }
  // Control characters, plus characters Windows forbids in a path.
  if (/[\u0000-\u001f\u007f<>"|?*]/.test(folder)) throw new DomainError('BACKUP_FOLDER_INVALID');
  // No ".." path segment (either separator).
  if (/(^|[\\/])\.\.([\\/]|$)/.test(folder)) throw new DomainError('BACKUP_FOLDER_INVALID');
  const windows = /^[A-Za-z]:[\\/]/.test(folder);
  const unc = /^\\\\[^\\/]+[\\/][^\\/]+/.test(folder);
  const posix = folder.startsWith('/');
  if (!windows && !unc && !posix) throw new DomainError('BACKUP_FOLDER_INVALID');
  return folder;
}

export function parseKeep(value: unknown): number {
  const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof number !== 'number' || !Number.isInteger(number) || number < BACKUP_LIMITS.minKeep || number > BACKUP_LIMITS.maxKeep) {
    throw new DomainError('BACKUP_KEEP_INVALID', { min: BACKUP_LIMITS.minKeep, max: BACKUP_LIMITS.maxKeep });
  }
  return number;
}

export function parseSchedule(value: unknown): string {
  if (typeof value !== 'string' || !SCHEDULE_PATTERN.test(value.trim())) {
    throw new DomainError('BACKUP_SCHEDULE_INVALID', { format: 'HH:MM' });
  }
  return value.trim();
}

export function parseEnabled(value: unknown): boolean {
  if (typeof value !== 'boolean') throw new DomainError('SETTING_VALUE_INVALID', { field: 'backup_enabled' });
  return value;
}

export function storedKeep(value: string | undefined, fallback: number): number {
  const number = Number(value);
  return Number.isInteger(number) && number >= BACKUP_LIMITS.minKeep && number <= BACKUP_LIMITS.maxKeep ? number : fallback;
}

export function storedSchedule(value: string | undefined): string {
  return value && SCHEDULE_PATTERN.test(value) ? value : DEFAULT_SCHEDULE;
}

/** Whether a backup script is present in this checkout (Vercel may exclude scripts). */
export async function scriptExists(target: BackupTarget): Promise<boolean> {
  const file = target === 'local' ? 'db-backup.ps1' : 'backup-neon.ps1';
  try {
    await access(join(repoRoot(), 'scripts', file));
    return true;
  } catch {
    return false;
  }
}

export function cloudConnectionConfigured(
  database: ReturnType<typeof detectDatabase>,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (env.ASSETX_NEON_URL?.trim()) return true;
  if (database.mode === 'cloud' && env.DATABASE_URL?.trim()) return true;
  return existsSync(neonUrlFile(env));
}

/** Read the newest dump and the tail of the log next to the host config file. */
export async function readBackupFolder(
  target: BackupTarget,
  folder: string,
  configPath = defaultBackupConfigPath(),
): Promise<BackupFolderStatus> {
  const pattern = target === 'local' ? LOCAL_PATTERN : CLOUD_PATTERN;
  const logPath = join(dirname(configPath), 'backup.log');
  let exists = false;
  let last: BackupFileInfo | null = null;
  try {
    const entries = await readdir(folder, { withFileTypes: true });
    let newest = 0;
    for (const entry of entries) {
      if (!entry.isFile() || !pattern.test(entry.name)) continue;
      const info = await stat(join(folder, entry.name));
      if (info.mtimeMs > newest) {
        newest = info.mtimeMs;
        last = { name: entry.name, bytes: info.size, modified_at: new Date(info.mtimeMs).toISOString() };
      }
    }
    exists = true;
  } catch {
    // A missing or unreadable folder is reported as "does not exist" with no last dump.
  }
  return { exists, last_backup: last, log_tail: await readLogTail(logPath) };
}

async function readLogTail(logPath: string): Promise<string[]> {
  try {
    const raw = await readFile(logPath, 'utf8');
    return raw
      .split(/\r?\n/)
      .filter(Boolean)
      .slice(-12)
      .map((line) => line.slice(0, 300));
  } catch {
    return [];
  }
}

/** Write the host config read by the PowerShell scripts (atomic replace, owner-only). */
export async function writeHostBackupConfig(configPath: string, config: HostBackupConfig): Promise<void> {
  try {
    await mkdir(dirname(configPath), { recursive: true, mode: 0o700 });
    const temporary = `${configPath}.${process.pid}.tmp`;
    await writeFile(temporary, `${JSON.stringify(config, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
    await rename(temporary, configPath);
  } catch {
    throw new DomainError('BACKUP_CONFIG_WRITE_FAILED');
  }
}
