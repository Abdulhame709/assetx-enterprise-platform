import { BadRequestException, Injectable } from '@nestjs/common';
import * as ExcelJS from 'exceljs';
import { CategoryService } from './category.service';
import { EmployeeService } from './employee.service';
import { LocationService } from './location.service';
import { StatusService } from './status.service';
import { AuditService } from './audit.service';
import { AUDIT_EVENTS } from '../core/constants/audit-events';
import { ImportMode, ImportUploadFile } from './asset-import.service';
import { assertImportRowCount, assertXlsxBuffer } from './import-limits';

export const MASTER_DATA_IMPORT_RESOURCES = ['categories', 'locations', 'statuses', 'employees'] as const;
export type MasterDataImportResource = typeof MASTER_DATA_IMPORT_RESOURCES[number];

export interface MasterDataImportIssue { row: number; field?: string; code: string; message: string; severity?: 'error' | 'warning'; }
export interface MasterDataImportPreviewRow { row: number; values: Record<string, string | number>; }
export interface MasterDataImportPreview {
  resource: MasterDataImportResource;
  total_rows: number;
  valid_rows: number;
  invalid_rows: number;
  mode: ImportMode;
  rows: MasterDataImportPreviewRow[];
  errors: MasterDataImportIssue[];
}
export interface MasterDataImportResult extends MasterDataImportPreview { imported: number; updated: number; skipped: number; }

type ParsedRow = {
  row: number;
  name: string;
  parent?: string;
  location_type?: LocationType;
  color?: string;
  department?: string;
  phone?: string;
  email?: string;
  code?: string;
  description?: string;
  responsible_person?: string;
  contact_info?: string;
  job_title?: string;
  employee_code?: string;
  update_id?: string;
};
type LocationType = 'building' | 'room' | 'warehouse' | 'workshop' | 'outdoor';

interface ExistingIndex {
  names: Set<string>;
  parentNames: Set<string>;
  locationKeys: Set<string>;
  categoryKeys: Set<string>;
  idsByName: Map<string, string>;
  idsByEmail: Map<string, string>;
  idsByKey: Map<string, string>;
}

const RESOURCE_CONFIG: Record<MasterDataImportResource, { sheet: string; headers: string[]; sample: Array<string | number> }> = {
  categories: { sheet: 'أنواع الأصول', headers: ['اسم النوع', 'النوع الأب', 'الكود'], sample: ['مثال: أجهزة تقنية', '', 'IT-EQ'] },
  locations: {
    sheet: 'المواقع',
    headers: ['اسم الموقع', 'الموقع الأب', 'نوع الموقع', 'المسؤول', 'بيانات التواصل', 'الوصف'],
    sample: ['مثال: المقر الرئيسي', '', 'building', 'م. أحمد', 'هاتف: 0500000000', 'وصف مختصر للموقع'],
  },
  statuses: { sheet: 'حالات الأصول', headers: ['اسم الحالة', 'اللون', 'الكود', 'الوصف'], sample: ['مثال: متاح', '#16a34a', 'AVAILABLE', 'الجهاز جاهز للتشغيل'] },
  employees: {
    sheet: 'الموظفون',
    headers: ['اسم الموظف', 'القسم', 'الهاتف', 'البريد الإلكتروني', 'المسمى الوظيفي', 'كود الموظف'],
    sample: ['مثال: أحمد محمد', 'تقنية المعلومات', '0500000000', 'ahmad@example.com', 'مهندس دعم', 'EMP-001'],
  },
};

const HEADER_ALIASES: Record<MasterDataImportResource, Record<string, string>> = {
  categories: { name: 'name', 'category name': 'name', 'asset type': 'name', 'اسم النوع': 'name', 'اسم التصنيف': 'name', 'نوع الأصل': 'name', 'النوع الأب': 'parent', 'التصنيف الأب': 'parent', 'الفئة الأب': 'parent', parent: 'parent', 'parent category': 'parent', code: 'code', 'الكود': 'code', 'كود النوع': 'code', 'كود التصنيف': 'code' },
  locations: { name: 'name', location: 'name', 'location name': 'name', 'اسم الموقع': 'name', 'الموقع الأب': 'parent', 'الموقع الرئيسي': 'parent', parent: 'parent', 'parent location': 'parent', location_type: 'location_type', 'location type': 'location_type', 'نوع الموقع': 'location_type', responsible_person: 'responsible_person', 'المسؤول': 'responsible_person', 'مسؤول الموقع': 'responsible_person', contact_info: 'contact_info', 'بيانات التواصل': 'contact_info', 'معلومات التواصل': 'contact_info', description: 'description', 'الوصف': 'description', 'وصف الموقع': 'description' },
  statuses: { name: 'name', status: 'name', 'status name': 'name', 'اسم الحالة': 'name', color: 'color', colour: 'color', 'اللون': 'color', code: 'code', 'الكود': 'code', 'كود الحالة': 'code', description: 'description', 'الوصف': 'description', 'وصف الحالة': 'description' },
  employees: { name: 'name', employee: 'name', 'employee name': 'name', 'اسم الموظف': 'name', department: 'department', 'القسم': 'department', phone: 'phone', mobile: 'phone', 'الهاتف': 'phone', 'الجوال': 'phone', email: 'email', 'e-mail': 'email', 'البريد الإلكتروني': 'email', 'البريد الالكتروني': 'email', job_title: 'job_title', 'المسمى الوظيفي': 'job_title', 'الوظيفة': 'job_title', employee_code: 'employee_code', 'كود الموظف': 'employee_code', 'الرقم الوظيفي': 'employee_code' },
};

const LOCATION_TYPES: Record<string, LocationType> = { building: 'building', 'مبنى': 'building', room: 'room', 'غرفة': 'room', warehouse: 'warehouse', 'مستودع': 'warehouse', workshop: 'workshop', 'ورشة': 'workshop', outdoor: 'outdoor', 'خارجي': 'outdoor' };
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Guard the descriptive WPF columns against oversized cells before hitting the database. */
function assertFieldLength(
  issues: MasterDataImportIssue[], row: number, field: string, value: string, max: number,
): void {
  if (value.length > max) {
    issues.push({
      row, field, code: 'IMPORT_FIELD_TOO_LONG',
      message: `قيمة الحقل «${field}» أطول من الحد المسموح (${max} حرفًا).`,
    });
  }
}

function key(value: string): string { return value.trim().replace(/\s+/g, ' ').toLocaleLowerCase(); }
function text(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'object' && 'text' in (value as Record<string, unknown>)) return String((value as { text?: unknown }).text ?? '').trim();
  return String(value).trim();
}
function isResource(value: string): value is MasterDataImportResource { return (MASTER_DATA_IMPORT_RESOURCES as readonly string[]).includes(value); }

@Injectable()
export class MasterDataImportService {
  constructor(
    private readonly categories: CategoryService,
    private readonly locations: LocationService,
    private readonly statuses: StatusService,
    private readonly employees: EmployeeService,
    private readonly audit: AuditService,
  ) {}

  async createTemplate(resource: MasterDataImportResource): Promise<Buffer> {
    const config = RESOURCE_CONFIG[resource];
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'AssetX';
    const sheet = workbook.addWorksheet(config.sheet, { views: [{ rightToLeft: true, state: 'frozen', ySplit: 1 }] });
    sheet.addRow(config.headers);
    sheet.addRow(config.sample);
    sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF123C69' } };
    sheet.columns.forEach((column) => { column.width = 23; });
    return Buffer.from(await workbook.xlsx.writeBuffer());
  }

  async preview(resource: string, file: ImportUploadFile, tenantId: string, mode: ImportMode = 'create'): Promise<MasterDataImportPreview> {
    const safeResource = this.resource(resource);
    const parsed = await this.parse(safeResource, file, tenantId, mode);
    return this.toPreview(safeResource, parsed.rows, parsed.errors, parsed.totalRows, mode);
  }

  async importSelected(
    resource: string,
    file: ImportUploadFile,
    tenantId: string,
    mode: ImportMode = 'create',
    userId: string | null = null,
  ): Promise<MasterDataImportResult> {
    const safeResource = this.resource(resource);
    const parsed = await this.parse(safeResource, file, tenantId, mode);
    const errors = [...parsed.errors];
    let imported = 0;
    let updated = 0;
    const categoryMap = new Map((await this.categories.list(tenantId)).map((item) => [key(item.name), item.id]));
    const locationMap = new Map((await this.locations.list(tenantId)).flatMap((item) => [[key(item.name), item.id], [key(item.full_path), item.id]]));
    for (const row of parsed.rows) {
      try {
        if (safeResource === 'categories') {
          const parentId = row.parent ? categoryMap.get(key(row.parent)) : undefined;
          if (row.update_id) {
            await this.categories.update(row.update_id, tenantId, { name: row.name, parent_id: parentId ?? null, code: row.code ?? null });
            updated += 1;
          } else {
            const created = await this.categories.create({ tenant_id: tenantId, name: row.name, parent_id: parentId ?? null, code: row.code ?? null });
            categoryMap.set(key(created.name), created.id);
            imported += 1;
          }
        } else if (safeResource === 'locations') {
          const parentId = row.parent ? locationMap.get(key(row.parent)) : undefined;
          if (row.update_id) {
            await this.locations.update(row.update_id, tenantId, {
              name: row.name,
              location_type: row.location_type,
              responsible_person: row.responsible_person ?? null,
              contact_info: row.contact_info ?? null,
              description: row.description ?? null,
            });
            updated += 1;
          } else {
            const created = await this.locations.create({
              tenant_id: tenantId,
              name: row.name,
              parent_id: parentId ?? null,
              location_type: row.location_type,
              responsible_person: row.responsible_person ?? null,
              contact_info: row.contact_info ?? null,
              description: row.description ?? null,
            });
            locationMap.set(key(created.name), created.id);
            locationMap.set(key(created.full_path), created.id);
            imported += 1;
          }
        } else if (safeResource === 'statuses') {
          if (row.update_id) {
            await this.statuses.update(row.update_id, tenantId, {
              name: row.name,
              color: row.color ?? null,
              code: row.code ?? null,
              description: row.description ?? null,
            });
            updated += 1;
          } else {
            await this.statuses.create({
              tenant_id: tenantId,
              name: row.name,
              color: row.color ?? null,
              code: row.code ?? null,
              description: row.description ?? null,
            });
            imported += 1;
          }
        } else {
          if (row.update_id) {
            await this.employees.update(row.update_id, tenantId, {
              name: row.name,
              department: row.department ?? null,
              phone: row.phone ?? null,
              email: row.email ?? null,
              job_title: row.job_title ?? null,
              employee_code: row.employee_code ?? null,
            });
            updated += 1;
          } else {
            await this.employees.create({
              tenant_id: tenantId,
              name: row.name,
              department: row.department ?? null,
              phone: row.phone ?? null,
              email: row.email ?? null,
              job_title: row.job_title ?? null,
              employee_code: row.employee_code ?? null,
            });
            imported += 1;
          }
        }
      } catch {
        errors.push({
          row: row.row,
          code: row.update_id ? 'IMPORT_UPDATE_FAILED' : 'IMPORT_CREATE_FAILED',
          message: row.update_id
            ? 'تعذر تحديث السجل؛ راجع البيانات والمراجع ثم أعد المحاولة.'
            : 'تعذر إنشاء السجل؛ راجع البيانات والمراجع ثم أعد المحاولة.',
        });
      }
    }
    await this.audit.log({
      tenant_id: tenantId, userId,
      action: AUDIT_EVENTS.IMPORT_EXECUTED, entity: `${safeResource}_import`, entityId: null,
      metadata: { mode, total_rows: parsed.totalRows, imported, updated, skipped: errors.length },
    }).catch(() => undefined);
    return { ...this.toPreview(safeResource, parsed.rows, errors, parsed.totalRows, mode), imported, updated, skipped: errors.length };
  }

  private resource(value: string): MasterDataImportResource {
    if (!isResource(value)) throw new BadRequestException('IMPORT_RESOURCE_INVALID');
    return value;
  }

  private async parse(resource: MasterDataImportResource, file: ImportUploadFile, tenantId: string, mode: ImportMode): Promise<{ rows: ParsedRow[]; errors: MasterDataImportIssue[]; totalRows: number }> {
    if (!file?.buffer?.length) throw new BadRequestException('IMPORT_FILE_REQUIRED');
    if (file.buffer.length > 2 * 1024 * 1024 || !/\.xlsx$/i.test(file.originalname ?? '')) throw new BadRequestException('IMPORT_FILE_INVALID');
    assertXlsxBuffer(file.buffer);
    const workbook = new ExcelJS.Workbook();
    try { await workbook.xlsx.load(file.buffer as never); } catch { throw new BadRequestException('IMPORT_FILE_INVALID'); }
    const sheet = workbook.worksheets[0];
    if (!sheet) throw new BadRequestException('IMPORT_SHEET_REQUIRED');
    assertImportRowCount(sheet.rowCount);
    const aliases = HEADER_ALIASES[resource];
    const headers = new Map<string, number>();
    sheet.getRow(1).eachCell((cell, column) => { const canonical = aliases[key(text(cell.value))]; if (canonical) headers.set(canonical, column); });
    const errors: MasterDataImportIssue[] = [];
    if (!headers.has('name')) errors.push({ row: 1, field: 'name', code: 'IMPORT_HEADER_REQUIRED', message: 'العمود المطلوب غير موجود: الاسم.' });
    if (errors.length) return { rows: [], errors, totalRows: Math.max(0, sheet.rowCount - 1) };

    const existing = await this.loadExisting(resource, tenantId);
    const fileNames = new Set<string>();
    const categoryKeys = new Set<string>(existing.categoryKeys);
    const parentNames = new Set<string>(existing.parentNames);
    const locationKeys = new Set<string>(existing.locationKeys);
    const rows: ParsedRow[] = [];
    let totalRows = 0;
    for (let rowNumber = 2; rowNumber <= sheet.rowCount; rowNumber += 1) {
      const excelRow = sheet.getRow(rowNumber);
      const value = (header: string) => { const column = headers.get(header); return column ? text(excelRow.getCell(column).value) : ''; };
      if (![...headers.values()].some((column) => text(excelRow.getCell(column).value))) continue;
      totalRows += 1;
      const name = value('name'); const parent = value('parent'); const before = errors.length;
      if (name.length < 2) errors.push({ row: rowNumber, field: 'name', code: 'IMPORT_NAME_INVALID', message: 'الاسم يجب أن يتكون من حرفين على الأقل.' });
      const normalizedName = key(name);
      if (resource === 'locations') {
        const parentKey = key(parent);
        if (parent && !parentNames.has(parentKey)) errors.push({ row: rowNumber, field: 'parent', code: 'IMPORT_PARENT_NOT_FOUND', message: `لم يتم العثور على الموقع الأب: ${parent}. ضع صف الموقع الأب قبل هذا الصف أو استخدم مساره الكامل.` });
        const uniqueKey = `${normalizedName}|${parentKey}`;
        const updateId = mode === 'update' ? existing.idsByKey.get(uniqueKey) : undefined;
        if (mode === 'create' && locationKeys.has(uniqueKey)) errors.push({ row: rowNumber, field: 'name', code: 'IMPORT_DUPLICATE', message: 'يوجد موقع نشط بالاسم والموقع الأب نفسيهما.' });
        if (mode === 'update' && !updateId) errors.push({ row: rowNumber, field: 'name', code: 'IMPORT_UPDATE_TARGET_NOT_FOUND', message: 'لا يوجد موقع نشط مطابق للتحديث (الاسم والموقع الأب).' });
        const typeText = value('location_type'); const locationType = typeText ? LOCATION_TYPES[key(typeText)] : undefined;
        if (typeText && !locationType) errors.push({ row: rowNumber, field: 'location_type', code: 'IMPORT_LOCATION_TYPE_INVALID', message: 'نوع الموقع غير صالح. استخدم building أو room أو warehouse أو workshop أو outdoor.' });
        const responsiblePerson = value('responsible_person');
        const contactInfo = value('contact_info');
        const description = value('description');
        assertFieldLength(errors, rowNumber, 'responsible_person', responsiblePerson, 120);
        assertFieldLength(errors, rowNumber, 'contact_info', contactInfo, 200);
        assertFieldLength(errors, rowNumber, 'description', description, 1000);
        if (errors.length === before) {
          if (mode === 'create') { locationKeys.add(uniqueKey); parentNames.add(normalizedName); }
          rows.push({
            row: rowNumber, name, parent: parent || undefined, location_type: locationType,
            responsible_person: responsiblePerson || undefined,
            contact_info: contactInfo || undefined,
            description: description || undefined,
            update_id: updateId,
          });
        }
      } else if (resource === 'categories') {
        const parentKey = key(parent);
        if (parent && !parentNames.has(parentKey)) errors.push({ row: rowNumber, field: 'parent', code: 'IMPORT_PARENT_NOT_FOUND', message: `لم يتم العثور على النوع الأب: ${parent}. ضع صف النوع الأب قبل هذا الصف.` });
        const uniqueKey = `${normalizedName}|${parentKey}`;
        const updateId = mode === 'update' ? existing.idsByKey.get(uniqueKey) : undefined;
        if (mode === 'create' && categoryKeys.has(uniqueKey)) errors.push({ row: rowNumber, field: 'name', code: 'IMPORT_DUPLICATE', message: 'يوجد نوع أصل نشط بالاسم نفسه تحت النوع الأب نفسه.' });
        if (mode === 'update' && !updateId) errors.push({ row: rowNumber, field: 'name', code: 'IMPORT_UPDATE_TARGET_NOT_FOUND', message: 'لا يوجد نوع أصل نشط مطابق للتحديث (الاسم والنوع الأب).' });
        const code = value('code');
        assertFieldLength(errors, rowNumber, 'code', code, 60);
        if (errors.length === before) {
          if (mode === 'create') { categoryKeys.add(uniqueKey); parentNames.add(normalizedName); }
          rows.push({ row: rowNumber, name, parent: parent || undefined, code: code || undefined, update_id: updateId });
        }
      } else if (resource === 'statuses') {
        const color = value('color');
        if (color && !/^#[0-9a-fA-F]{6}$/.test(color)) errors.push({ row: rowNumber, field: 'color', code: 'IMPORT_COLOR_INVALID', message: 'لون الحالة يجب أن يكون بصيغة HEX مثل #2563eb.' });
        const updateId = mode === 'update' ? existing.idsByName.get(normalizedName) : undefined;
        if (mode === 'create' && (existing.names.has(normalizedName) || fileNames.has(normalizedName))) errors.push({ row: rowNumber, field: 'name', code: 'IMPORT_DUPLICATE', message: 'توجد حالة أصل نشطة بالاسم نفسه.' });
        if (mode === 'update' && !updateId) errors.push({ row: rowNumber, field: 'name', code: 'IMPORT_UPDATE_TARGET_NOT_FOUND', message: 'لا توجد حالة أصل نشطة مطابقة للتحديث.' });
        const code = value('code');
        const description = value('description');
        assertFieldLength(errors, rowNumber, 'code', code, 60);
        assertFieldLength(errors, rowNumber, 'description', description, 1000);
        if (errors.length === before) {
          if (mode === 'create') fileNames.add(normalizedName);
          rows.push({
            row: rowNumber, name, color: color || undefined,
            code: code || undefined, description: description || undefined,
            update_id: updateId,
          });
        }
      } else {
        const email = value('email');
        if (email && !EMAIL_PATTERN.test(email)) errors.push({ row: rowNumber, field: 'email', code: 'IMPORT_EMAIL_INVALID', message: 'البريد الإلكتروني غير صالح.' });
        const updateId = mode === 'update'
          ? (email ? existing.idsByEmail.get(email.toLowerCase()) : undefined) ?? existing.idsByName.get(normalizedName)
          : undefined;
        if (mode === 'create' && (existing.names.has(normalizedName) || fileNames.has(normalizedName))) errors.push({ row: rowNumber, field: 'name', code: 'IMPORT_DUPLICATE', message: 'يوجد موظف نشط بالاسم نفسه.' });
        if (mode === 'update' && !updateId) errors.push({ row: rowNumber, field: 'name', code: 'IMPORT_UPDATE_TARGET_NOT_FOUND', message: 'لا يوجد موظف نشط مطابق للتحديث (البريد أو الاسم).' });
        const jobTitle = value('job_title');
        const employeeCode = value('employee_code');
        assertFieldLength(errors, rowNumber, 'job_title', jobTitle, 120);
        assertFieldLength(errors, rowNumber, 'employee_code', employeeCode, 60);
        if (errors.length === before) {
          if (mode === 'create') fileNames.add(normalizedName);
          rows.push({
            row: rowNumber, name, department: value('department') || undefined,
            phone: value('phone') || undefined, email: email || undefined,
            job_title: jobTitle || undefined, employee_code: employeeCode || undefined,
            update_id: updateId,
          });
        }
      }
    }
    return { rows, errors, totalRows };
  }

  private async loadExisting(resource: MasterDataImportResource, tenantId: string): Promise<ExistingIndex> {
    const empty = {
      parentNames: new Set<string>(), locationKeys: new Set<string>(), categoryKeys: new Set<string>(),
      idsByEmail: new Map<string, string>(), idsByKey: new Map<string, string>(),
    };
    if (resource === 'categories') {
      const values = await this.categories.list(tenantId);
      const names = new Set(values.map((item) => key(item.name)));
      const byId = new Map(values.map((item) => [item.id, item]));
      const categoryKeys = new Set(values.map((item) => `${key(item.name)}|${key(byId.get(item.parent_id ?? '')?.name ?? '')}`));
      const idsByKey = new Map(values.map((item) => [`${key(item.name)}|${key(byId.get(item.parent_id ?? '')?.name ?? '')}`, item.id]));
      const idsByName = new Map(values.map((item) => [key(item.name), item.id]));
      return { ...empty, names, parentNames: names, locationKeys: new Set(), categoryKeys, idsByName, idsByKey };
    }
    if (resource === 'locations') {
      const values = await this.locations.list(tenantId);
      const parentNames = new Set(values.flatMap((item) => [key(item.name), key(item.full_path)]));
      const byId = new Map(values.map((item) => [item.id, item]));
      const locationKeys = new Set<string>();
      const idsByKey = new Map<string, string>();
      for (const item of values) {
        const parent = item.parent_id ? byId.get(item.parent_id) : undefined;
        // The template asks for the parent name, but a full path is accepted too.
        const parentKeys = new Set([key(parent?.name ?? ''), key(parent?.full_path ?? '')]);
        for (const parentKey of parentKeys) {
          const uniqueKey = `${key(item.name)}|${parentKey}`;
          locationKeys.add(uniqueKey);
          idsByKey.set(uniqueKey, item.id);
        }
      }
      const idsByName = new Map(values.flatMap((item) => [[key(item.name), item.id], [key(item.full_path), item.id]]));
      return { ...empty, names: new Set(values.map((item) => key(item.name))), parentNames, locationKeys, idsByName, idsByKey };
    }
    if (resource === 'statuses') {
      const values = await this.statuses.list(tenantId);
      return { ...empty, names: new Set(values.map((item) => key(item.name))), idsByName: new Map(values.map((item) => [key(item.name), item.id])) };
    }
    const values = await this.employees.list(tenantId);
    return {
      ...empty,
      names: new Set(values.map((item) => key(item.name))),
      idsByName: new Map(values.map((item) => [key(item.name), item.id])),
      idsByEmail: new Map(values.filter((item) => item.email).map((item) => [item.email!.toLowerCase(), item.id])),
    };
  }

  private toPreview(resource: MasterDataImportResource, rows: ParsedRow[], errors: MasterDataImportIssue[], totalRows: number, mode: ImportMode): MasterDataImportPreview {
    return {
      resource,
      total_rows: totalRows,
      valid_rows: rows.length,
      invalid_rows: new Set(errors.filter((error) => error.row > 1).map((error) => error.row)).size,
      mode,
      rows: rows.slice(0, 20).map((row) => {
        const values: Record<string, string | number> = { name: row.name };
        if (row.parent !== undefined) values.parent = row.parent;
        if (row.location_type !== undefined) values.location_type = row.location_type;
        if (row.color !== undefined) values.color = row.color;
        if (row.department !== undefined) values.department = row.department;
        if (row.phone !== undefined) values.phone = row.phone;
        if (row.email !== undefined) values.email = row.email;
        if (row.code !== undefined) values.code = row.code;
        if (row.description !== undefined) values.description = row.description;
        if (row.responsible_person !== undefined) values.responsible_person = row.responsible_person;
        if (row.contact_info !== undefined) values.contact_info = row.contact_info;
        if (row.job_title !== undefined) values.job_title = row.job_title;
        if (row.employee_code !== undefined) values.employee_code = row.employee_code;
        return { row: row.row, values };
      }),
      errors,
    };
  }
}
