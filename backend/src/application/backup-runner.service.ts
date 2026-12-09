/**
 * BackupRunnerService — runs the repository's PowerShell backup scripts from the
 * self-hosted backend. It is intentionally unavailable on serverless hosts:
 * Vercel has no pg_dump and no persistent folder.
 */
import { Injectable } from '@nestjs/common';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { DomainError } from '../common/http/domain-error';
import { BACKUP_TASK_NAME, BackupTarget, canRunBackupScripts, repoRoot, scriptExists } from './backup-settings';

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

  /** Whether the Windows scheduled task exists (self-hosted only). */
  async taskRegistered(): Promise<boolean> {
    if (!canRunBackupScripts()) return false;
    return new Promise((resolve) => {
      const child = spawn('schtasks.exe', ['/Query', '/TN', BACKUP_TASK_NAME], { windowsHide: true, stdio: 'ignore' });
      child.on('error', () => resolve(false));
      child.on('close', (code) => resolve(code === 0));
    });
  }

  /** Apply a new daily time to an existing scheduled task; failures are non-fatal. */
  async syncSchedule(schedule: string): Promise<boolean> {
    if (!canRunBackupScripts()) return false;
    if (!(await this.taskRegistered())) return false;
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
