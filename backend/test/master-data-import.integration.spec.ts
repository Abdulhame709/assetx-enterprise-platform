import * as ExcelJS from 'exceljs';
import { createHarness, Harness } from './support/db.harness';
import { MasterDataImportService } from '../src/application/master-data-import.service';
import { StatusService } from '../src/application/status.service';
import { StatusRepository } from '../src/infrastructure/repositories/status.repository';

async function workbook(headers: string[], rows: Array<Array<string | number>>): Promise<Buffer> {
  const file = new ExcelJS.Workbook();
  const sheet = file.addWorksheet('بيانات');
  sheet.addRow(headers);
  rows.forEach((row) => sheet.addRow(row));
  return Buffer.from(await file.xlsx.writeBuffer());
}

describe('Master-data Excel import — integration', () => {
  let h: Harness;
  let importer: MasterDataImportService;

  beforeAll(async () => {
    h = await createHarness();
    const statuses = new StatusService(new StatusRepository(h.db), h.db, h.audit);
    importer = new MasterDataImportService(h.categories, h.locations, statuses, h.employees, h.audit);
  });

  async function preview(resource: 'categories' | 'locations' | 'statuses' | 'employees', headers: string[], rows: Array<Array<string | number>>) {
    return importer.preview(resource, { originalname: `${resource}.xlsx`, buffer: await workbook(headers, rows) }, h.tenantA);
  }

  async function execute(resource: 'categories' | 'locations' | 'statuses' | 'employees', headers: string[], rows: Array<Array<string | number>>) {
    return importer.importSelected(resource, { originalname: `${resource}.xlsx`, buffer: await workbook(headers, rows) }, h.tenantA);
  }

  it('imports parent-first asset categories after preview and prevents duplicate category names', async () => {
    const rows = [['فئة اختبار رئيسية', ''], ['فئة اختبار فرعية', 'فئة اختبار رئيسية']];
    const inspected = await preview('categories', ['اسم النوع', 'النوع الأب'], rows);
    expect(inspected.valid_rows).toBe(2); expect(inspected.invalid_rows).toBe(0);
    expect((await execute('categories', ['اسم النوع', 'النوع الأب'], rows)).imported).toBe(2);
    expect((await h.categories.list(h.tenantA)).some((item) => item.name === 'فئة اختبار فرعية')).toBe(true);
    const duplicate = await preview('categories', ['اسم النوع'], [['فئة اختبار رئيسية']]);
    expect(duplicate.errors.some((issue) => issue.code === 'IMPORT_DUPLICATE')).toBe(true);
  });

  it('allows the same imported category name under different parents but blocks same-parent duplicates', async () => {
    const rows = [
      ['استيراد أب أول', ''],
      ['استيراد أب ثان', ''],
      ['اسم مشترك مستورد', 'استيراد أب أول'],
      ['اسم مشترك مستورد', 'استيراد أب ثان'],
    ];
    const inspected = await preview('categories', ['اسم النوع', 'النوع الأب'], rows);
    expect(inspected.valid_rows).toBe(4);
    expect(inspected.invalid_rows).toBe(0);
    expect((await execute('categories', ['اسم النوع', 'النوع الأب'], rows)).imported).toBe(4);
    const duplicate = await preview('categories', ['اسم النوع', 'النوع الأب'], [['اسم مشترك مستورد', 'استيراد أب أول']]);
    expect(duplicate.errors.some((issue) => issue.code === 'IMPORT_DUPLICATE')).toBe(true);
  });

  it('imports parent-first locations with localized types and blocks an invalid location type', async () => {
    const rows = [['مبنى اختبار Excel', '', 'مبنى'], ['غرفة اختبار Excel', 'مبنى اختبار Excel', 'غرفة']];
    const inspected = await preview('locations', ['اسم الموقع', 'الموقع الأب', 'نوع الموقع'], rows);
    expect(inspected.valid_rows).toBe(2); expect(inspected.invalid_rows).toBe(0);
    expect((await execute('locations', ['اسم الموقع', 'الموقع الأب', 'نوع الموقع'], rows)).imported).toBe(2);
    const locations = await h.locations.list(h.tenantA);
    expect(locations.find((item) => item.name === 'غرفة اختبار Excel')?.full_path).toContain('مبنى اختبار Excel');
    const invalid = await preview('locations', ['اسم الموقع', 'نوع الموقع'], [['موقع غير صالح', 'مخزن مخصص']]);
    expect(invalid.errors.some((issue) => issue.code === 'IMPORT_LOCATION_TYPE_INVALID')).toBe(true);
  });

  it('imports colored statuses and blocks invalid HEX colors before execution', async () => {
    const inspected = await preview('statuses', ['اسم الحالة', 'اللون'], [['حالة استيراد مؤسسية', '#2563eb']]);
    expect(inspected.valid_rows).toBe(1); expect(inspected.invalid_rows).toBe(0);
    expect((await execute('statuses', ['اسم الحالة', 'اللون'], [['حالة استيراد مؤسسية', '#2563eb']])).imported).toBe(1);
    const invalid = await preview('statuses', ['اسم الحالة', 'اللون'], [['حالة بلون غير صالح', 'blue']]);
    expect(invalid.errors.some((issue) => issue.code === 'IMPORT_COLOR_INVALID')).toBe(true);
  });

  it('imports employees with contact fields and blocks invalid email before execution', async () => {
    const inspected = await preview('employees', ['اسم الموظف', 'القسم', 'الهاتف', 'البريد الإلكتروني'], [['موظف استيراد Excel', 'العمليات', '0500000000', 'excel.employee@example.com']]);
    expect(inspected.valid_rows).toBe(1); expect(inspected.invalid_rows).toBe(0);
    expect((await execute('employees', ['اسم الموظف', 'القسم', 'الهاتف', 'البريد الإلكتروني'], [['موظف استيراد Excel', 'العمليات', '0500000000', 'excel.employee@example.com']])).imported).toBe(1);
    expect((await h.employees.list(h.tenantA)).find((item) => item.name === 'موظف استيراد Excel')?.email).toBe('excel.employee@example.com');
    const invalid = await preview('employees', ['اسم الموظف', 'البريد الإلكتروني'], [['موظف بريد غير صالح', 'not-an-email']]);
    expect(invalid.errors.some((issue) => issue.code === 'IMPORT_EMAIL_INVALID')).toBe(true);
  });

  it('reports master-data errors with the responsible field', async () => {
    const invalidEmail = await preview('employees', ['اسم الموظف', 'البريد الإلكتروني'], [['موظف بريد غير صالح', 'not-an-email']]);
    expect(invalidEmail.errors[0]).toMatchObject({ field: 'email', code: 'IMPORT_EMAIL_INVALID' });

    const invalidColor = await preview('statuses', ['اسم الحالة', 'اللون'], [['حالة بلون غير صالح', 'blue']]);
    expect(invalidColor.errors[0]).toMatchObject({ field: 'color', code: 'IMPORT_COLOR_INVALID' });
  });

  it('updates an existing status by name in update mode and audits the run', async () => {
    const createRows: Array<Array<string | number>> = [['حالة تحديث الاستيراد', '#112233']];
    await importer.importSelected('statuses', { originalname: 'statuses.xlsx', buffer: await workbook(['اسم الحالة', 'اللون'], createRows) }, h.tenantA);
    const headers = ['اسم الحالة', 'اللون'];
    const updateRows: Array<Array<string | number>> = [['حالة تحديث الاستيراد', '#aabbcc']];

    const inspected = await importer.preview('statuses', { originalname: 'statuses.xlsx', buffer: await workbook(headers, updateRows) }, h.tenantA, 'update');
    expect(inspected.mode).toBe('update');
    expect(inspected.valid_rows).toBe(1);
    expect(inspected.invalid_rows).toBe(0);

    const result = await importer.importSelected('statuses', { originalname: 'statuses.xlsx', buffer: await workbook(headers, updateRows) }, h.tenantA, 'update');
    expect(result).toMatchObject({ imported: 0, updated: 1, skipped: 0 });
    await h.db.setTenant(h.tenantA);
    const saved = await h.db.query<{ color: string | null }>(
      `SELECT color FROM statuses WHERE tenant_id = $1 AND name = $2`, [h.tenantA, 'حالة تحديث الاستيراد']);
    expect(saved.rows[0]?.color).toBe('#aabbcc');

    const events = await h.db.query<{ action_type: string }>(
      `SELECT action_type FROM audit_events WHERE tenant_id = $1 AND table_name = 'statuses_import' AND action_type = 'IMPORT_EXECUTED'`,
      [h.tenantA]);
    expect(events.rows.length).toBeGreaterThan(0);
  });

  it('updates a nested location identified by its parent name in update mode', async () => {
    const createRows: Array<Array<string | number>> = [
      ['أب تحديث المواقع', '', 'مبنى'],
      ['غرفة تحديث المواقع', 'أب تحديث المواقع', 'غرفة'],
    ];
    await importer.importSelected('locations', { originalname: 'locations.xlsx', buffer: await workbook(['اسم الموقع', 'الموقع الأب', 'نوع الموقع'], createRows) }, h.tenantA);
    const headers = ['اسم الموقع', 'الموقع الأب', 'نوع الموقع'];
    const updateRows: Array<Array<string | number>> = [['غرفة تحديث المواقع', 'أب تحديث المواقع', 'ورشة']];

    const inspected = await importer.preview('locations', { originalname: 'locations.xlsx', buffer: await workbook(headers, updateRows) }, h.tenantA, 'update');
    expect(inspected).toMatchObject({ valid_rows: 1, invalid_rows: 0, mode: 'update' });

    const result = await importer.importSelected('locations', { originalname: 'locations.xlsx', buffer: await workbook(headers, updateRows) }, h.tenantA, 'update');
    expect(result).toMatchObject({ imported: 0, updated: 1 });
    const locations = await h.locations.list(h.tenantA);
    expect(locations.find((item) => item.name === 'غرفة تحديث المواقع')?.location_type).toBe('workshop');
  });

  it('refuses an update-mode row that matches no existing record', async () => {
    const inspected = await importer.preview(
      'statuses',
      { originalname: 'statuses.xlsx', buffer: await workbook(['اسم الحالة'], [['حالة غير موجودة للتحديث']]) },
      h.tenantA,
      'update',
    );
    expect(inspected.valid_rows).toBe(0);
    expect(inspected.errors[0]).toMatchObject({ field: 'name', code: 'IMPORT_UPDATE_TARGET_NOT_FOUND' });
  });

  // ---------- WPF parity columns (022) ----------
  it('imports the 022 descriptive columns for categories, locations, statuses and employees', async () => {
    const categoryHeaders = ['اسم النوع', 'النوع الأب', 'الكود'];
    const locationHeaders = ['اسم الموقع', 'الموقع الأب', 'نوع الموقع', 'المسؤول', 'بيانات التواصل', 'الوصف'];
    const statusHeaders = ['اسم الحالة', 'اللون', 'الكود', 'الوصف'];
    const employeeHeaders = ['اسم الموظف', 'القسم', 'الهاتف', 'البريد الإلكتروني', 'المسمى الوظيفي', 'كود الموظف'];

    expect((await execute('categories', categoryHeaders, [['فئة WPF', '', 'CAT-WPF']])).imported).toBe(1);
    expect((await execute('locations', locationHeaders, [['موقع WPF', '', 'مستودع', 'م. سارة', 'هاتف: 123', 'مستودع قطع الغيار']])).imported).toBe(1);
    expect((await execute('statuses', statusHeaders, [['حالة WPF', '#0ea5e9', 'ST-WPF', 'وصف الحالة']])).imported).toBe(1);
    expect((await execute('employees', employeeHeaders, [['موظف WPF', 'العمليات', '0500000000', 'wpf@example.com', 'فني صيانة', 'EMP-WPF']])).imported).toBe(1);

    const categories = await h.categories.list(h.tenantA);
    expect(categories.find((item) => item.name === 'فئة WPF')?.code).toBe('CAT-WPF');
    const location = (await h.locations.list(h.tenantA)).find((item) => item.name === 'موقع WPF');
    expect(location).toMatchObject({
      responsible_person: 'م. سارة', contact_info: 'هاتف: 123', description: 'مستودع قطع الغيار',
    });
    const employee = (await h.employees.list(h.tenantA)).find((item) => item.name === 'موظف WPF');
    expect(employee).toMatchObject({ job_title: 'فني صيانة', employee_code: 'EMP-WPF' });
    await h.db.setTenant(h.tenantA);
    const status = await h.db.query<{ code: string | null; description: string | null }>(
      `SELECT code, description FROM statuses WHERE tenant_id = $1 AND name = $2`, [h.tenantA, 'حالة WPF']);
    expect(status.rows[0]).toMatchObject({ code: 'ST-WPF', description: 'وصف الحالة' });
  });

  it('rejects an oversized descriptive cell before execution', async () => {
    const inspected = await preview(
      'locations',
      ['اسم الموقع', 'الوصف'],
      [['موقع وصف طويل', 'ا'.repeat(1001)]],
    );
    expect(inspected.valid_rows).toBe(0);
    expect(inspected.errors[0]).toMatchObject({ field: 'description', code: 'IMPORT_FIELD_TOO_LONG' });
  });

  it('builds templates with the 022 headers so operators can fill them', async () => {
    const buffer = await importer.createTemplate('employees');
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(buffer as never);
    const headers = (book.worksheets[0].getRow(1).values as Array<string | undefined>).filter(Boolean);
    expect(headers).toEqual(['اسم الموظف', 'القسم', 'الهاتف', 'البريد الإلكتروني', 'المسمى الوظيفي', 'كود الموظف']);
  });
});
