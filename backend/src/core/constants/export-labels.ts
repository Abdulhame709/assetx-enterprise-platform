/**
 * Export labels — Arabic/English display text for report titles and column
 * headers. Presentation only: used by the report generators and the report
 * meta service so an Arabic report never prints raw field names.
 */
import { ExportResource } from '../entities/export.entity';

export type ReportLang = 'ar' | 'en';

export const RESOURCE_TITLES: Record<ExportResource, Record<ReportLang, string>> = {
  assets: { ar: 'تقرير الأصول', en: 'Assets Report' },
  movements: { ar: 'تقرير حركات الأصول', en: 'Asset Movements Report' },
  inventory: { ar: 'تقرير الجرد', en: 'Inventory Report' },
  audit: { ar: 'سجل التدقيق', en: 'Audit Log' },
  dashboard: { ar: 'ملخص مؤشرات الأصول', en: 'Assets Dashboard Summary' },
  'asset-locations': { ar: 'تقرير مواقع الأصول', en: 'Asset Locations Report' },
  'asset-types': { ar: 'تقرير أنواع الأصول', en: 'Asset Types Report' },
  duplicates: { ar: 'تقرير الأصول المكررة والمتشابهة', en: 'Duplicate & Similar Assets Report' },
  'inventory-form': { ar: 'نموذج الجرد الميداني', en: 'Field Inventory Form' },
  'employee-custody': { ar: 'كشف عهدة الموظفين', en: 'Employee Custody Report' },
  'dq-duplicate-ids': { ar: 'جودة البيانات: أرقام تسلسلية وباركودات مكررة', en: 'Data quality: Duplicate serial numbers & barcodes' },
  'dq-missing-fields': { ar: 'جودة البيانات: أصول ببيانات ناقصة', en: 'Data quality: Assets with missing details' },
  'dq-naming': { ar: 'جودة البيانات: تعارض الأسماء والرموز', en: 'Data quality: Name and code conflicts' },
  'dq-anomalies': { ar: 'جودة البيانات: كميات وأسعار وتواريخ شاذة', en: 'Data quality: Quantity, price and date anomalies' },
  'dq-stale': { ar: 'جودة البيانات: أصول لم يتم التحقق منها', en: 'Data quality: Stale / unverified assets' },
  'dq-movements': { ar: 'جودة البيانات: حركات مشبوهة', en: 'Data quality: Suspicious movements' },
};

export const PROFILE_NAMES: Record<string, Record<ReportLang, string>> = {
  executive: { ar: 'تنفيذي', en: 'Executive' },
  finance: { ar: 'مالي', en: 'Finance' },
  auditor: { ar: 'مدقق', en: 'Auditor' },
  inventory: { ar: 'جرد', en: 'Inventory' },
  compliance: { ar: 'امتثال', en: 'Compliance' },
};

export const AGGREGATE_NAMES: Record<string, Record<ReportLang, string>> = {
  count: { ar: 'العدد', en: 'Count' },
  sum: { ar: 'المجموع', en: 'Sum' },
  avg: { ar: 'المتوسط', en: 'Average' },
  min: { ar: 'الأدنى', en: 'Minimum' },
  max: { ar: 'الأعلى', en: 'Maximum' },
};

/** Column header per field key. English values match the profile defaults. */
export const COLUMN_LABELS: Record<string, Record<ReportLang, string>> = {
  // assets
  name: { ar: 'اسم الأصل', en: 'Asset' },
  full_asset_code: { ar: 'رمز الأصل', en: 'Asset Code' },
  base_asset_code: { ar: 'رمز الأصل', en: 'Asset Code' },
  category_name: { ar: 'الفئة', en: 'Category' },
  status_name: { ar: 'الحالة', en: 'Status' },
  location_name: { ar: 'الموقع', en: 'Location' },
  employee_name: { ar: 'المستلم', en: 'Custodian' },
  employee_code: { ar: 'الرقم الوظيفي', en: 'Employee No' },
  department: { ar: 'القسم', en: 'Department' },
  job_title: { ar: 'المسمى الوظيفي', en: 'Job title' },
  custody_date: { ar: 'تاريخ العهدة', en: 'Custody date' },
  quantity: { ar: 'الكمية', en: 'Qty' },
  purchase_price: { ar: 'سعر الشراء', en: 'Purchase Price' },
  purchase_date: { ar: 'تاريخ الشراء', en: 'Purchase Date' },
  depreciation_rate: { ar: 'نسبة الإهلاك', en: 'Depreciation Rate' },
  useful_life: { ar: 'العمر الإنتاجي (سنة)', en: 'Useful Life' },
  serial_number: { ar: 'الرقم التسلسلي', en: 'Serial No' },
  barcode: { ar: 'الباركود', en: 'Barcode' },
  reference_number: { ar: 'الرقم المرجعي', en: 'Reference number' },
  is_active: { ar: 'نشط', en: 'Active' },
  notes: { ar: 'ملاحظات', en: 'Notes' },
  legacy_code: { ar: 'الكود القديم', en: 'Legacy Code' },
  // movements
  asset_name: { ar: 'الأصل', en: 'Asset' },
  asset_code: { ar: 'رمز الأصل', en: 'Asset Code' },
  movement_type: { ar: 'نوع الحركة', en: 'Movement type' },
  status: { ar: 'الحالة', en: 'Status' },
  from_location_name: { ar: 'من موقع', en: 'From location' },
  to_location_name: { ar: 'إلى موقع', en: 'To location' },
  from_employee_name: { ar: 'من المستلم', en: 'From custodian' },
  to_employee_name: { ar: 'إلى المستلم', en: 'To custodian' },
  from_status_name: { ar: 'من حالة', en: 'From status' },
  to_status_name: { ar: 'إلى حالة', en: 'To status' },
  performed_by_name: { ar: 'نفّذها', en: 'Performed by' },
  created_at: { ar: 'تاريخ الإنشاء', en: 'Created at' },
  approved_at: { ar: 'تاريخ الاعتماد', en: 'Approved at' },
  reason: { ar: 'السبب', en: 'Reason' },
  // inventory
  expected_quantity: { ar: 'الكمية المتوقعة', en: 'Expected Qty' },
  actual_quantity: { ar: 'الكمية الفعلية', en: 'Actual Qty' },
  expected_location_name: { ar: 'الموقع المتوقع', en: 'Expected Location' },
  actual_location_name: { ar: 'الموقع الفعلي', en: 'Actual Location' },
  expected_location_path: { ar: 'الموقع المتوقع', en: 'Expected Location' },
  actual_location_path: { ar: 'الموقع الفعلي', en: 'Actual Location' },
  expected_employee_name: { ar: 'المستلم المتوقع', en: 'Expected Custodian' },
  actual_employee_name: { ar: 'المستلم الفعلي', en: 'Actual Custodian' },
  expected_status_name: { ar: 'الحالة المتوقعة', en: 'Expected Status' },
  actual_status_name: { ar: 'الحالة الفعلية', en: 'Actual Status' },
  result: { ar: 'النتيجة', en: 'Result' },
  // audit
  action_type: { ar: 'الإجراء', en: 'Action' },
  entity: { ar: 'الكيان', en: 'Entity' },
  entity_id: { ar: 'معرّف الكيان', en: 'Entity ID' },
  user_name: { ar: 'المستخدم', en: 'User' },
  ip_address: { ar: 'عنوان IP', en: 'IP address' },
  metadata: { ar: 'التفاصيل', en: 'Details' },
  // dashboard + grouped output
  section: { ar: 'القسم', en: 'Section' },
  metric: { ar: 'المؤشر', en: 'Metric' },
  value: { ar: 'القيمة', en: 'Value' },
  count: { ar: 'العدد', en: 'Count' },
  sum: { ar: 'المجموع', en: 'Sum' },
  avg: { ar: 'المتوسط', en: 'Average' },
  min: { ar: 'الأدنى', en: 'Minimum' },
  max: { ar: 'الأعلى', en: 'Maximum' },
  // report center: locations / types / duplicates / field-inventory form
  row_no: { ar: '#', en: '#' },
  parent_name: { ar: 'يتبع', en: 'Parent' },
  level: { ar: 'المستوى', en: 'Level' },
  direct_count: { ar: 'أصول مباشرة', en: 'Direct assets' },
  total_count: { ar: 'إجمالي الأصول', en: 'Total assets' },
  total_value: { ar: 'إجمالي القيمة', en: 'Total value' },
  assets_count: { ar: 'عدد الأصول', en: 'Assets' },
  total_quantity: { ar: 'إجمالي الكمية', en: 'Total quantity' },
  group_no: { ar: 'المجموعة', en: 'Group' },
  actual_status: { ar: 'الحالة الفعلية', en: 'Actual status' },
  checked: { ar: 'تم الجرد', en: 'Checked' },
  // data quality
  issue: { ar: 'المشكلة', en: 'Issue' },
  last_seen: { ar: 'آخر ظهور', en: 'Last seen' },
  last_seen_source: { ar: 'مصدر آخر ظهور', en: 'Seen via' },
  days_since: { ar: 'عدد الأيام', en: 'Days' },
};

/**
 * Header text for a column. A caller-supplied label always wins unless it is
 * just the raw key or the profile's English default and the report is Arabic.
 */
export function columnLabel(key: string, label: string | undefined, lang: ReportLang): string {
  const known = COLUMN_LABELS[key];
  if (!known) return label ?? key;
  if (!label || label === key) return known[lang];
  if (lang === 'ar' && label === known.en) return known.ar;
  return label;
}

/** Fields that can be added up in a totals row (money and quantities only). */
export const ADDITIVE_KEYS = new Set([
  'purchase_price', 'quantity', 'expected_quantity', 'actual_quantity', 'count', 'sum',
  'direct_count', 'total_count', 'assets_count', 'total_quantity', 'total_value',
]);

/** Columns left empty on the blank field-inventory form (the writing cells). */
export const BLANK_FORM_KEYS = new Set(['actual_quantity', 'actual_status', 'checked', 'notes']);

/** Fields printed with thousands separators and (for money) two decimals. */
export const MONEY_KEYS = new Set(['purchase_price', 'sum', 'avg', 'min', 'max', 'total_value']);
export const NUMERIC_KEYS = new Set([
  ...MONEY_KEYS, 'quantity', 'expected_quantity', 'actual_quantity', 'count', 'depreciation_rate', 'useful_life',
  'direct_count', 'total_count', 'assets_count', 'total_quantity', 'level', 'days_since',
]);

/** Fixed texts printed by the report generators (PDF / Excel). */
export const REPORT_TEXT: Record<ReportLang, {
  generatedAt: string; generatedBy: string; total: string; page: string; of: string; draft: string;
  noData: string; summary: string; preparedBy: string; reviewedBy: string; approvedBy: string; signature: string;
  member: string; committeeChair: string; date: string; rowsCount: string; sheet: string;
}> = {
  ar: {
    generatedAt: 'تاريخ الإصدار', generatedBy: 'أصدره', total: 'الإجمالي', page: 'صفحة', of: 'من', draft: 'مسودة',
    noData: 'لا توجد بيانات للعرض', summary: 'الملخص', preparedBy: 'أعدّه', reviewedBy: 'راجعه', approvedBy: 'اعتمده',
    signature: 'التوقيع', member: 'عضو', committeeChair: 'رئيس اللجنة', date: 'التاريخ', rowsCount: 'عدد السجلات', sheet: 'التقرير',
  },
  en: {
    generatedAt: 'Generated', generatedBy: 'Generated by', total: 'Total', page: 'Page', of: 'of', draft: 'DRAFT',
    noData: 'No data to display', summary: 'Summary', preparedBy: 'Prepared by', reviewedBy: 'Reviewed by', approvedBy: 'Approved by',
    signature: 'Signature', member: 'Member', committeeChair: 'Committee Chair', date: 'Date', rowsCount: 'Records', sheet: 'Report',
  },
};

/**
 * The signature slots a report prints when the organization has not named its own.
 * The custody report is a hand-over sheet, so its defaults are the people who sign it.
 */
export function defaultSignatureLabels(resource: ExportResource | undefined, lang: ReportLang): string[] {
  if (resource === 'employee-custody') {
    return lang === 'en' ? ['Employee', 'Storekeeper', 'Manager'] : ['الموظف', 'أمين المخزن', 'المدير'];
  }
  const text = REPORT_TEXT[lang];
  return [`${text.member} 1`, `${text.member} 2`, `${text.member} 3`, `${text.member} 4`, text.committeeChair];
}
