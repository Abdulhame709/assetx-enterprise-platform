import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/api/client', () => ({
  API_BASE_URL: '/api',
  ApiError: class ApiError extends Error {},
}));

import { importErrorsCsv } from './asset-import-api';

describe('import error report', () => {
  it('exports the full error list as UTF-8 CSV with a header', () => {
    const csv = importErrorsCsv([
      { row: 2, field: 'quantity', code: 'IMPORT_QUANTITY_INVALID', message: 'الكمية غير صالحة' },
      { row: 3, field: 'name', code: 'IMPORT_DUPLICATE', message: 'تكرار' },
    ], ['الصف', 'العمود', 'الرمز', 'الرسالة']);
    expect(csv.startsWith('\ufeff"الصف","العمود","الرمز","الرسالة"')).toBe(true);
    expect(csv.split('\r\n')).toHaveLength(3);
    expect(csv).toContain('"2","quantity","IMPORT_QUANTITY_INVALID","الكمية غير صالحة"');
  });

  it('quotes embedded quotes and neutralises spreadsheet formulas', () => {
    const csv = importErrorsCsv([
      { row: 4, field: 'name', code: 'X', message: 'say "hi"' },
      { row: 5, field: 'name', code: 'Y', message: '=1+1' },
    ], ['row', 'field', 'code', 'message']);
    expect(csv).toContain('"say ""hi"""');
    expect(csv).toContain('"\'=1+1"');
  });
});
