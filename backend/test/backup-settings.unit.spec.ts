/**
 * Unit tests — backup settings rules (paths, retention, schedule, host detection).
 */
import {
  BACKUP_LIMITS,
  DEFAULT_SCHEDULE,
  detectDatabase,
  isServerless,
  parseBackupFolder,
  parseEnabled,
  parseKeep,
  parseSchedule,
  parseTaskSchedule,
  storedKeep,
  storedSchedule,
} from '../src/application/backup-settings';

describe('backup settings rules', () => {
  it('accepts Windows, UNC and POSIX folders', () => {
    expect(parseBackupFolder('D:\\Backups\\AssetX')).toBe('D:\\Backups\\AssetX');
    expect(parseBackupFolder('  C:/Backups/AssetX  ')).toBe('C:/Backups/AssetX');
    expect(parseBackupFolder('\\\\server\\share\\assetx')).toBe('\\\\server\\share\\assetx');
    expect(parseBackupFolder('/var/backups/assetx')).toBe('/var/backups/assetx');
  });

  it('rejects relative paths, traversal and characters Windows forbids', () => {
    expect(() => parseBackupFolder('Backups\\AssetX')).toThrow('BACKUP_FOLDER_INVALID');
    expect(() => parseBackupFolder('D:\\Backups\\..\\Windows')).toThrow('BACKUP_FOLDER_INVALID');
    expect(() => parseBackupFolder('/var/../etc')).toThrow('BACKUP_FOLDER_INVALID');
    expect(() => parseBackupFolder('D:\\Backups|Bad')).toThrow('BACKUP_FOLDER_INVALID');
    expect(() => parseBackupFolder('')).toThrow('BACKUP_FOLDER_INVALID');
    expect(() => parseBackupFolder(42)).toThrow('BACKUP_FOLDER_INVALID');
    expect(() => parseBackupFolder(`D:\\${'x'.repeat(BACKUP_LIMITS.maxFolderLength)}`)).toThrow('BACKUP_FOLDER_INVALID');
  });

  it('validates the number of copies and the daily time', () => {
    expect(parseKeep(1)).toBe(1);
    expect(parseKeep(365)).toBe(365);
    expect(parseKeep('21')).toBe(21);
    expect(() => parseKeep(0)).toThrow('BACKUP_KEEP_INVALID');
    expect(() => parseKeep(366)).toThrow('BACKUP_KEEP_INVALID');
    expect(() => parseKeep(2.5)).toThrow('BACKUP_KEEP_INVALID');
    expect(parseSchedule('00:00')).toBe('00:00');
    expect(parseSchedule('23:59')).toBe('23:59');
    expect(() => parseSchedule('24:00')).toThrow('BACKUP_SCHEDULE_INVALID');
    expect(() => parseSchedule('9:30')).toThrow('BACKUP_SCHEDULE_INVALID');
    expect(parseEnabled(true)).toBe(true);
    expect(() => parseEnabled('yes')).toThrow('SETTING_VALUE_INVALID');
  });

  it('falls back on corrupt stored values', () => {
    expect(storedKeep('oops', 14)).toBe(14);
    expect(storedKeep('999', 14)).toBe(14);
    expect(storedKeep('7', 14)).toBe(7);
    expect(storedSchedule('99:99')).toBe(DEFAULT_SCHEDULE);
    expect(storedSchedule('07:05')).toBe('07:05');
  });

  it('detects local and cloud databases and their provider', () => {
    expect(detectDatabase({ DATABASE_URL: 'postgres://u:p@localhost:5432/assetx' }).mode).toBe('local');
    expect(detectDatabase({ DATABASE_URL: 'postgres://u:p@127.0.0.1:5432/assetx' }).mode).toBe('local');
    const neon = detectDatabase({ DATABASE_URL: 'postgres://u:p@ep-cool-1.eu-central-1.aws.neon.tech/assetx' });
    expect(neon.mode).toBe('cloud');
    expect(neon.provider).toBe('neon');
    const supabase = detectDatabase({ DATABASE_URL: 'postgres://u:p@db.example.supabase.co/assetx' });
    expect(supabase.mode).toBe('cloud');
    expect(supabase.provider).toBe('supabase');
    expect(detectDatabase({ ASSETX_BACKUP_MODE: 'local', DATABASE_URL: 'postgres://u:p@neon.tech/db' }).mode).toBe('local');
  });

  it('treats Vercel/Lambda runtimes as serverless', () => {
    expect(isServerless({ VERCEL: '1' })).toBe(true);
    expect(isServerless({ AWS_LAMBDA_FUNCTION_NAME: 'fn' })).toBe(true);
    expect(isServerless({})).toBe(false);
  });

  it('reads the scheduled task trigger from schtasks XML', () => {
    const daily = `<?xml version="1.0" encoding="UTF-16"?>
      <Task version="1.3" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
        <Triggers><CalendarTrigger><StartBoundary>2026-12-03T13:30:00+03:00</StartBoundary>
          <ScheduleByDay><DaysInterval>1</DaysInterval></ScheduleByDay></CalendarTrigger></Triggers>
      </Task>`;
    expect(parseTaskSchedule(daily)).toEqual({ daily: true, start_time: '13:30' });

    const weekly = `<Task version="1.3"><Triggers><CalendarTrigger>
        <StartBoundary>2026-12-03T09:30:00+03:00</StartBoundary>
        <ScheduleByWeek><WeeksInterval>1</WeeksInterval></ScheduleByWeek>
      </CalendarTrigger></Triggers></Task>`;
    expect(parseTaskSchedule(weekly)).toEqual({ daily: false, start_time: '09:30' });

    expect(parseTaskSchedule('ERROR: The system cannot find the file specified.')).toBeNull();
    expect(parseTaskSchedule('<Task version="1.3"></Task>')).toEqual({ daily: false, start_time: null });
  });
});
