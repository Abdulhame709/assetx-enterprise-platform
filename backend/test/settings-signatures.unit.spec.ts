/**
 * Unit tests — per-report signature labels (organization settings).
 */
import 'reflect-metadata';
import { SettingsService, MAX_SIGNATURE_SLOTS } from '../src/application/settings.service';
import { defaultSignatureLabels } from '../src/core/constants/export-labels';

class FakeDb {
  readonly values = new Map<string, string>();

  async queryAsTenant<T>(_tenantId: string, sql: string, params: unknown[]): Promise<{ rows: T[] }> {
    if (/INSERT INTO settings/i.test(sql)) {
      this.values.set(String(params[1]), String(params[2]));
      return { rows: [] };
    }
    if (/SELECT setting_value FROM settings/i.test(sql)) {
      const value = this.values.get(String(params[1]));
      return { rows: (value === undefined ? [] : [{ setting_value: value }]) as T[] };
    }
    return { rows: [] };
  }
}

describe('report signature labels', () => {
  it('starts empty so every report keeps its default strip', async () => {
    const service = new SettingsService(new FakeDb() as never);
    await expect(service.getSignatureLabels('t1')).resolves.toEqual({});
  });

  it('saves labels per report and reads them back', async () => {
    const db = new FakeDb();
    const service = new SettingsService(db as never);
    await service.updateSignatureLabels('t1', {
      'employee-custody': ['  الموظف ', 'أمين المخزن', 'المدير'],
      assets: ['Prepared by', 'Reviewed by'],
    });
    await expect(service.getSignatureLabels('t1')).resolves.toEqual({
      'employee-custody': ['الموظف', 'أمين المخزن', 'المدير'],
      assets: ['Prepared by', 'Reviewed by'],
    });
  });

  it('an empty list resets that report to the defaults', async () => {
    const db = new FakeDb();
    const service = new SettingsService(db as never);
    await service.updateSignatureLabels('t1', { assets: ['A'] });
    await service.updateSignatureLabels('t1', { assets: [] });
    await expect(service.getSignatureLabels('t1')).resolves.toEqual({});
  });

  it('rejects an unknown report and too many slots', async () => {
    const service = new SettingsService(new FakeDb() as never);
    await expect(service.updateSignatureLabels('t1', { nope: ['A'] })).rejects.toThrow();
    await expect(service.updateSignatureLabels('t1', {
      assets: Array.from({ length: MAX_SIGNATURE_SLOTS + 1 }, (_, i) => `S${i}`),
    })).rejects.toThrow();
  });

  it('keeps the custody hand-over strip as its default and the committee strip elsewhere', () => {
    expect(defaultSignatureLabels('employee-custody', 'ar')).toEqual(['الموظف', 'أمين المخزن', 'المدير']);
    expect(defaultSignatureLabels('employee-custody', 'en')).toEqual(['Employee', 'Storekeeper', 'Manager']);
    expect(defaultSignatureLabels('assets', 'en')).toEqual(['Member 1', 'Member 2', 'Member 3', 'Member 4', 'Committee Chair']);
  });
});
