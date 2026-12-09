/**
 * BackupRunnerService — runs the repository's PowerShell backup scripts from the
 * self-hosted backend. It is intentionally unavailable on serverless hosts:
 * Vercel has no pg_dump and no persistent folder.
 */
import { Injectable } from '@nestjs/common';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { DomainError } from '../common/http/domain-error';
import { BACKUP_TASK_NAME, BackupTarget, ScheduledTaskInfo, canRunBackupScripts, parseTaskSchedule, repoRoot, scriptExists } from './backup-settings';

export interface BackupRunOptions {
  folder: string;
  keep: number;
  configPath: string;
  /** Neon URL already present in the backend environment (never placed in arguments). */
  databaseUrl?: string;
}

export interface BackupRunResult {
  ok: boolean;
  target: BackupTarget;
  output: string;
  duration_ms: number;
}

const MAX_OUTPUT = 8000;
const TIMEOUT_MS = 20 * 60 * 1000;

function appendChunk(current: string, chunk: Buffer): string {
  const next = current + chunk.toString('utf8');
  return next.length > MAX_OUTPUT ? next.slice(-MAX_OUTPUT) : next;
}

@Injectable()
export class BackupRunnerService {
  private running: BackupTarget | null = null;

  isRunning(): BackupTarget | null {
    return this.running;
  }

  async run(target: BackupTarget, options: BackupRunOptions): Promise<BackupRunResult> {
    if (!canRunBackupScripts()) throw new DomainError('BACKUP_NOT_AVAILABLE');
    if (this.running) throw new DomainError('BACKUP_ALREADY_RUNNING', { target: this.running });
    // Take the lock before the first await so two requests cannot both start a run.
    this.running = target;
    const started = Date.now();
    try {
      if (!(await scriptExists(target))) throw new DomainError('BACKUP_SCRIPT_MISSING', { target });

      const script = join(repoRoot(), 'scripts', target === 'local' ? 'db-backup.ps1' : 'backup-neon.ps1');
      const args = [
        '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
        '-File', script, '-Force',
        '-BackupDir', options.folder,
        '-Keep', String(options.keep),
        '-ConfigPath', options.configPath,
      ];
      const env: NodeJS.ProcessEnv = { ...process.env, ASSETX_BACKUP_CONFIG: options.configPath };
      // The Neon script reads either ASSETX_NEON_URL or its own file; keep the URL out of argv.
      if (target === 'cloud' && options.databaseUrl && !env.ASSETX_NEON_URL) {
        env.ASSETX_NEON_URL = options.databaseUrl;
      }

      const outcome = await new Promise<{ code: number; output: string }>((resolve, reject) => {
        const child = spawn('powershell.exe', args, { cwd: repoRoot(), env, windowsHide: true });
        let captured = '';
        const timer = setTimeout(() => {
          child.kill();
          reject(new DomainError('BACKUP_TIMEOUT'));
        }, TIMEOUT_MS);
        child.stdout?.on('data', (chunk: Buffer) => { captured = appendChunk(captured, chunk); });
        child.stderr?.on('data', (chunk: Buffer) => { captured = appendChunk(captured, chunk); });
        child.on('error', () => {
          clearTimeout(timer);
          reject(new DomainError('BACKUP_START_FAILED'));
        });
        child.on('close', (code) => {
          clearTimeout(timer);
          resolve({ code: code ?? -1, output: captured.trim() });
        });
      });
      // A non-zero exit is a normal backup failure: the caller shows the log.
      const output = outcome.code === 0 ? outcome.output : `${outcome.output}\n[exit ${outcome.code}]`.trim();
      return { ok: outcome.code === 0, target, output, duration_ms: Date.now() - started };
    } finally {
      this.running = null;
    }
  }

  /** The registered Windows task, or null when it does not exist (self-hosted only). */
  async taskStatus(): Promise<ScheduledTaskInfo | null> {
    if (!canRunBackupScripts()) return null;
    const xml = await new Promise<string | null>((resolve) => {
      const child = spawn('schtasks.exe', ['/Query', '/TN', BACKUP_TASK_NAME, '/XML'], { windowsHide: true });
      const chunks: Buffer[] = [];
      child.stdout?.on('data', (chunk: Buffer) => { chunks.push(chunk); });
      child.on('error', () => resolve(null));
      child.on('close', (code) => resolve(code === 0 ? decodeXml(Buffer.concat(chunks)) : null));
    });
    return xml ? parseTaskSchedule(xml) : null;
  }

  /** Whether the Windows scheduled task exists (self-hosted only). */
  async taskRegistered(): Promise<boolean> {
    return (await this.taskStatus()) !== null;
  }

  /**
   * Apply a new time to an existing daily task. A legacy weekly task is left
   * alone: the screen tells the owner to re-run db-backup-setup.ps1 instead,
   * because /Change cannot turn a weekly trigger into a daily one.
   */
  async syncSchedule(schedule: string): Promise<boolean> {
    const status = await this.taskStatus();
    if (!status || !status.daily) return false;
    if (status.start_time === schedule) return true;
    return new Promise((resolve) => {
      const child = spawn('schtasks.exe', ['/Change', '/TN', BACKUP_TASK_NAME, '/ST', schedule], {
        windowsHide: true,
        stdio: 'ignore',
      });
      child.on('error', () => resolve(false));
      child.on('close', (code) => resolve(code === 0));
    });
  }
}

/** `schtasks /XML` says UTF-16 but usually prints UTF-8; accept both. */
function decodeXml(buffer: Buffer): string {
  if (buffer.length > 2 && buffer[0] === 0xff && buffer[1] === 0xfe) return buffer.subarray(2).toString('utf16le');
  const sample = Math.min(buffer.length, 400);
  let zeros = 0;
  for (let index = 1; index < sample; index += 2) if (buffer[index] === 0) zeros += 1;
  if (zeros > sample / 4) return buffer.toString('utf16le');
  return buffer.toString('utf8');
}
