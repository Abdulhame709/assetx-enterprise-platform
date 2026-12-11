/**
 * Integration tests — backup settings stored with organization settings and
 * mirrored to the host config read by the PowerShell scripts. Real PGlite.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHarness, Harness } from './support/db.harness';
import { SettingsService } from '../src/application/settings.service';
import { DEFAULT_CLOUD_KEEP, DEFAULT_LOCAL_KEEP, DEFAULT_SCHEDULE } from '../src/application/backup-settings';

describe('Backups — integration', () => {
  let h: Harness;
  let settings: SettingsService;
  let dir: string;
  const previousConfig = process.env.ASSETX_BACKUP_CONFIG;

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'ax-backup-'));
    process.env.ASSETX_BACKUP_CONFIG = join(dir, 'backup.json');
    h = await createHarness();
    settings = new SettingsService(h.db);
  });

  afterAll(() => {
    if (previousConfig === undefined) delete process.env.ASSETX_BACKUP_CONFIG;
    else process.env.ASSETX_BACKUP_CONFIG = previousConfig;
    rmSync(dir, { recursive: true, force: true });
  });

  it('starts with safe defaults and reports the live database', async () => {
    const view = await settings.getBackup(h.tenantA);
    expect(view.database.mode).toBe('local');
    expect(view.database.reachable).toBe(true);
    expect(view.local.enabled).toBe(true);
    expect(view.local.keep).toBe(DEFAULT_LOCAL_KEEP);
    expect(view.local.schedule).toBe(DEFAULT_SCHEDULE);
    expect(view.cloud.keep).toBe(DEFAULT_CLOUD_KEEP);
    expect(view.capabilities.config_writable).toBe(true);
    expect(view.capabilities.config_path).toBe(process.env.ASSETX_BACKUP_CONFIG);
  });

  it('saves folder, retention and time and writes the host config', async () => {
    const view = await settings.updateBackup(h.tenantA, {
      local_folder: 'D:\\Backups\\AssetX',
      local_keep: 21,
      local_schedule: '01:05',
      cloud_folder: 'E:\\Backups\\Neon',
      cloud_keep: 6,
    });
    expect(view.local.folder).toBe('D:\\Backups\\AssetX');
    expect(view.local.keep).toBe(21);
    expect(view.local.schedule).toBe('01:05');
    expect(view.cloud.folder).toBe('E:\\Backups\\Neon');
    expect(view.cloud.keep).toBe(6);

    const config = JSON.parse(readFileSync(process.env.ASSETX_BACKUP_CONFIG!, 'utf8'));
    expect(config.local).toMatchObject({ folder: 'D:\\Backups\\AssetX', keep: 21, schedule: '01:05' });
    expect(config.cloud).toMatchObject({ folder: 'E:\\Backups\\Neon', keep: 6 });
  });

  it('keeps backup settings separate per tenant', async () => {
    const b = await settings.getBackup(h.tenantB);
    expect(b.local.keep).toBe(DEFAULT_LOCAL_KEEP);
    expect(b.local.folder).not.toBe('D:\\Backups\\AssetX');
  });

  it('rejects invalid folders, retention and times', async () => {
    await expect(settings.updateBackup(h.tenantA, { local_folder: 'relative\\path' })).rejects.toThrow('BACKUP_FOLDER_INVALID');
    await expect(settings.updateBackup(h.tenantA, { local_keep: 0 })).rejects.toThrow('BACKUP_KEEP_INVALID');
    await expect(settings.updateBackup(h.tenantA, { local_schedule: '25:00' })).rejects.toThrow('BACKUP_SCHEDULE_INVALID');
    await expect(settings.updateBackup(h.tenantA, { cloud_folder: 'D:\\Bad|Name' })).rejects.toThrow('BACKUP_FOLDER_INVALID');
  });
});
