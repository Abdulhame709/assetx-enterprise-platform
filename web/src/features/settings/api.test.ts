import { describe, expect, it } from 'vitest';
import { mapBackupSettings, mapReportDesigner, mapSettings } from './api';

describe('mapSettings', () => {
  it('maps a full settings payload', () => {
    expect(mapSettings({
      organization_name: 'شركة المثال', logo: 'data:image/png;base64,AAAA', report_signatures: true, report_orientation: 'landscape',
    })).toEqual({
      organization_name: 'شركة المثال', logo: 'data:image/png;base64,AAAA', report_signatures: true, report_orientation: 'landscape',
    });
  });

  it('falls back to safe defaults for missing or unknown values', () => {
    expect(mapSettings(null)).toEqual({ organization_name: '', logo: null, report_signatures: false, report_orientation: 'auto' });
    expect(mapSettings({ logo: '', report_orientation: 'sideways' })).toMatchObject({ logo: null, report_orientation: 'auto' });
  });
});

describe('mapReportDesigner', () => {
  it('maps the catalog, labels and saved columns', () => {
    const designer = mapReportDesigner({
      rows_per_page: 25, show_totals: false, row_numbers: true,
      columns: { assets: ['name', 'status_name'], audit: [] },
      widths: { assets: { name: 30, status_name: 'x' }, audit: {} },
      row_heights: { assets: 'tall', audit: 'huge', dashboard: 40 },
      font_sizes: { assets: 12, audit: 30 },
      catalog: { assets: { columns: ['name', 'status_name', 'notes'], defaults: ['name'] } },
      labels: { name: { ar: 'اسم الأصل', en: 'Asset' } },
      titles: { assets: { ar: 'تقرير الأصول', en: 'Assets Report' } },
    });
    expect(designer.rows_per_page).toBe(25);
    expect(designer.show_totals).toBe(false);
    expect(designer.row_numbers).toBe(true);
    expect(designer.columns).toEqual({ assets: ['name', 'status_name'] });
    expect(designer.widths).toEqual({ assets: { name: 30 } });
    expect(designer.row_heights).toEqual({ assets: 'tall', dashboard: 40 });
    expect(designer.font_sizes).toEqual({ assets: 12 });
    expect(designer.catalog.assets.columns).toHaveLength(3);
    expect(designer.labels.name.ar).toBe('اسم الأصل');
  });

  it('uses safe defaults for missing values', () => {
    expect(mapReportDesigner(null)).toEqual({
      rows_per_page: 0, show_totals: true, row_numbers: false, columns: {}, widths: {},
      row_heights: {}, font_sizes: {}, catalog: {}, labels: {}, titles: {},
    });
  });
});

describe('mapBackupSettings', () => {
  it('maps folders, statuses and capabilities', () => {
    const backup = mapBackupSettings({
      database: { mode: 'cloud', provider: 'neon', server: 'neondb', version: 'PostgreSQL 17', reachable: true, checked_at: '2026-12-09T10:00:00Z' },
      capabilities: {
        serverless: false, platform: 'win32', can_run: true, config_writable: true,
        config_path: 'C:\\Users\\x\\.assetx\\backup.json', scripts: { local: true, cloud: true }, task_registered: true,
        task_daily: true, task_time: '13:30',
      },
      local: {
        enabled: true, folder: 'D:\\Backups', keep: 21, schedule: '01:05', folder_exists: true,
        last_backup: { name: 'assetx-20261209.dump', bytes: 2048, modified_at: '2026-12-09T01:05:00Z' },
        log_tail: ['OK assetx-20261209.dump'],
      },
      cloud: {
        enabled: false, folder: 'E:\\Neon', keep: 6, connection_configured: true, folder_exists: false,
        last_backup: null, log_tail: [],
      },
      running: 'local',
    });
    expect(backup.database).toMatchObject({ mode: 'cloud', provider: 'neon', reachable: true });
    expect(backup.capabilities).toMatchObject({ can_run: true, scripts: { local: true, cloud: true }, task_daily: true, task_time: '13:30' });
    expect(backup.local).toMatchObject({ folder: 'D:\\Backups', keep: 21, schedule: '01:05' });
    expect(backup.local.last_backup?.name).toBe('assetx-20261209.dump');
    expect(backup.cloud.enabled).toBe(false);
    expect(backup.running).toBe('local');
  });

  it('falls back safely on an empty payload', () => {
    const backup = mapBackupSettings(null);
    expect(backup.database.mode).toBe('local');
    expect(backup.database.reachable).toBe(false);
    expect(backup.capabilities.can_run).toBe(false);
    expect(backup.capabilities.task_daily).toBe(false);
    expect(backup.capabilities.task_time).toBeNull();
    expect(backup.local).toMatchObject({ enabled: true, keep: 14, schedule: '13:30', last_backup: null, log_tail: [] });
    expect(backup.cloud).toMatchObject({ enabled: true, keep: 10, connection_configured: false });
    expect(backup.running).toBeNull();
  });
});
