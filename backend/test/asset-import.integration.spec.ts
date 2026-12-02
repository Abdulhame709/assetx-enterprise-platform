import * as ExcelJS from 'exceljs';
import { createHarness, Harness } from './support/db.harness';
import { AssetImportService } from '../src/application/asset-import.service';

async function workbook(headers: string[], rows: string[][]): Promise<Buffer> {
  const file = new ExcelJS.Workbook();
  const sheet = file.addWorksheet('بيانات');
  sheet.addRow(headers);
  rows.forEach((row) => sheet.addRow(row));
  return Buffer.from(await file.xlsx.writeBuffer());
}

describe('Asset Excel import — one name = one base code', () => {
  let h: Harness;
  let importer: AssetImportService;
  let category = ''; let location = ''; let status = '';

  beforeAll(async () => {
    h = await createHarness();
    importer = new AssetImportService(h.db, h.assets, h.audit);
    await h.db.setTenant(h.tenantA);
    category = (await h.db.query<{ name: string }>('SELECT name FROM asset_categories WHERE id = $1', [h.refA.category])).rows[0].name;
    location = (await h.db.query<{ full_path: string }>('SELECT full_path FROM locations WHERE id = $1', [h.refA.location])).rows[0].full_path;
    status = (await h.db.query<{ name: string }>('SELECT name FROM statuses WHERE id = $1', [h.refA.status])).rows[0].name;
  });

  const headers = ['اسم الأصل', 'نوع الأصل', 'الموقع', 'الحالة', 'الكمية', 'ملاحظات'];
  const file = async (rows: string[][]) => ({ originalname: 'assets.xlsx', buffer: await workbook(headers, rows) });

  it('accepts same-name rows that differ in notes, shares one code, and rejects fully identical rows', async () => {
    const rows = [
      ['كراسي أبو يدين', category, location, status, '5', 'دفعة أولى'],
      ['كراسي ابو  يدين', category, location, status, '2', 'دفعة ثانية'],
      ['كراسي أبو يدين', category, location, status, '1', 'دفعة أولى'],
    ];
    const inspected = await importer.preview(await file(rows), h.tenantA);
    expect(inspected.valid_rows).toBe(2);
    expect(inspected.errors.filter((issue) => issue.code === 'IMPORT_DUPLICATE')).toHaveLength(1);

    const result = await importer.importSelected(await file(rows.slice(0, 2)), h.tenantA);
    expect(result.imported).toBe(2);
    await h.db.setTenant(h.tenantA);
    const saved = await h.db.query<{ base_asset_code: string; full_asset_code: string }>(
      `SELECT base_asset_code, full_asset_code FROM assets WHERE tenant_id = $1 AND name LIKE 'كراسي%'`, [h.tenantA]);
    expect(saved.rows).toHaveLength(2);
    expect(new Set(saved.rows.map((r) => r.base_asset_code)).size).toBe(1);
    expect(new Set(saved.rows.map((r) => r.full_asset_code)).size).toBe(2);
  });

  it('the legacy-code column keeps same-name rows apart and is stored in its own column, not the notes', async () => {
    const withLegacy = ['اسم الأصل', 'نوع الأصل', 'الموقع', 'الحالة', 'الكمية', 'ملاحظات', 'الكود القديم'];
    const rows = [
      ['مكاتب إدارة', category, location, status, '1', '', ''],
      ['مكاتب إدارة', category, location, status, '1', '', '2025-0038-13'],
      ['مكاتب إدارة', category, location, status, '1', '', '2025-0038-13'],
    ];
    const upload = async (r: string[][]) => ({ originalname: 'assets.xlsx', buffer: await workbook(withLegacy, r) });
    const inspected = await importer.preview(await upload(rows), h.tenantA);
    expect(inspected.valid_rows).toBe(2);
    expect(inspected.errors.filter((issue) => issue.code === 'IMPORT_DUPLICATE')).toHaveLength(1);
    await importer.importSelected(await upload(rows.slice(0, 2)), h.tenantA);
    await h.db.setTenant(h.tenantA);
    const saved = await h.db.query<{ notes: string | null; legacy_code: string | null }>(
      `SELECT notes, legacy_code FROM assets WHERE tenant_id = $1 AND name = 'مكاتب إدارة' ORDER BY legacy_code NULLS FIRST`, [h.tenantA]);
    expect(saved.rows.map((r) => r.legacy_code)).toEqual([null, '2025-0038-13']);
    expect(saved.rows.every((r) => !r.notes)).toBe(true);
  });

  it('reports every error with its field, never truncates, and counts invalid rows once', async () => {
    const wideHeaders = ['اسم الأصل', 'نوع الأصل', 'الموقع', 'الحالة', 'الكمية', 'سعر الشراء', 'تاريخ الشراء'];
    const upload = async (rows: string[][]) => ({ originalname: 'assets.xlsx', buffer: await workbook(wideHeaders, rows) });
    const inspected = await importer.preview(await upload([
      // Three distinct problems on one row.
      ['أ', category, location, status, '0', '-5', 'not-a-date'],
      // Unknown category on a second row.
      ['جهاز لوحي', 'نوع غير موجود', location, status, '1', '10', ''],
    ]), h.tenantA);
    expect(inspected.invalid_rows).toBe(2);
    expect(inspected.errors.filter((issue) => issue.row === 2).map((issue) => issue.field))
      .toEqual(expect.arrayContaining(['name', 'quantity', 'purchase_price', 'purchase_date']));
    expect(inspected.errors.every((issue) => issue.code && issue.message)).toBe(true);

    const many = Array.from({ length: 60 }, (_, index) => [`جهاز ${index}`, 'نوع غير موجود', location, status, '1', '0', '']);
    const bulk = await importer.preview(await upload(many), h.tenantA);
    expect(bulk.total_rows).toBe(60);
    expect(bulk.invalid_rows).toBe(60);
    expect(bulk.errors).toHaveLength(60);
  });

  it('updates exactly one matched asset in update mode and leaves omitted columns untouched', async () => {
    const employee = await h.employees.create({ tenant_id: h.tenantA, name: 'مستلم استيراد التحديث' });
    const created = await h.assets.create({
      tenant_id: h.tenantA, name: 'حاسوب تحديث الاستيراد', category_id: h.refA.category,
      location_id: h.refA.location, status_id: h.refA.status, quantity: 1,
      employee_id: employee.id, notes: 'ملاحظة أصلية', legacy_code: 'IMP-UPDATE-1',
    });

    const updateHeaders = ['اسم الأصل', 'نوع الأصل', 'الموقع', 'الحالة', 'الكمية', 'الكود القديم'];
    const upload = { originalname: 'assets.xlsx', buffer: await workbook(updateHeaders, [
      ['حاسوب تحديث الاستيراد', category, location, status, '9', 'IMP-UPDATE-1'],
    ]) };
    const inspected = await importer.preview(upload, h.tenantA, 'update');
    expect(inspected.mode).toBe('update');
    expect(inspected.valid_rows).toBe(1);
    expect(inspected.errors).toHaveLength(0);

    const result = await importer.importSelected(upload, h.tenantA, 'update');
    expect(result.updated).toBe(1);
    expect(result.imported).toBe(0);

    await h.db.setTenant(h.tenantA);
    const saved = await h.db.query<{ quantity: number; notes: string | null; employee_id: string | null }>(
      `SELECT quantity, notes, employee_id FROM assets WHERE id = $1`, [created.id]);
    expect(saved.rows[0].quantity).toBe(9);
    expect(saved.rows[0].notes).toBe('ملاحظة أصلية');
    expect(saved.rows[0].employee_id).toBe(employee.id);

    const events = await h.db.query<{ action_type: string }>(
      `SELECT action_type FROM audit_events WHERE tenant_id = $1 AND table_name = 'asset' AND record_id = $2 AND action_type = 'ASSET_UPDATED'`,
      [h.tenantA, created.id]);
    expect(events.rows.length).toBeGreaterThan(0);
  });

  it('refuses to update when the identifier matches nothing or more than one asset', async () => {
    const headers = ['اسم الأصل', 'نوع الأصل', 'الموقع', 'الحالة', 'الكمية', 'الكود القديم'];
    const upload = async (legacy: string) => ({
      originalname: 'assets.xlsx',
      buffer: await workbook(headers, [['حاسوب بلا مطابقة', category, location, status, '1', legacy]]),
    });
    const missing = await importer.preview(await upload('IMP-NOT-FOUND'), h.tenantA, 'update');
    expect(missing.valid_rows).toBe(0);
    expect(missing.errors[0]).toMatchObject({ field: 'identifier', code: 'IMPORT_UPDATE_TARGET_NOT_FOUND' });

    // Two assets sharing a legacy code make the row ambiguous; the importer must not guess.
    for (const quantity of [1, 2]) {
      await h.assets.create({
        tenant_id: h.tenantA, name: `حاسوب مكرر ${quantity}`, category_id: h.refA.category,
        location_id: h.refA.location, status_id: h.refA.status, quantity,
        legacy_code: 'IMP-AMBIGUOUS-1',
      });
    }
    const ambiguous = await importer.preview(await upload('IMP-AMBIGUOUS-1'), h.tenantA, 'update');
    expect(ambiguous.valid_rows).toBe(0);
    expect(ambiguous.errors[0]).toMatchObject({ field: 'identifier', code: 'IMPORT_UPDATE_AMBIGUOUS' });
  });
});
