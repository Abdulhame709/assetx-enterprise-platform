/**
 * Report catalog — the columns each report offers and the ones shown by default.
 * Presentation only. Feeds the Report Designer (Settings) and the Report Center
 * (Reports page) so both agree on what can be printed.
 */
import { ExportResource } from '../entities/export.entity';

export interface ReportCatalogEntry {
  /** every column the report can show, in the natural order */
  columns: string[];
  /** columns printed when the user has not customised the report */
  defaults: string[];
}

export const REPORT_CATALOG: Partial<Record<ExportResource, ReportCatalogEntry>> = {
  assets: {
    columns: [
      'base_asset_code', 'name', 'category_name', 'status_name', 'location_name', 'employee_name', 'quantity',
      'purchase_price', 'purchase_date', 'serial_number', 'barcode', 'reference_number', 'depreciation_rate',
      'useful_life', 'is_active', 'notes', 'legacy_code',
    ],
    defaults: ['base_asset_code', 'name', 'category_name', 'status_name', 'location_name', 'employee_name', 'quantity', 'purchase_price'],
  },
  'asset-locations': {
    columns: ['location_name', 'parent_name', 'level', 'direct_count', 'total_count', 'total_value'],
    defaults: ['location_name', 'parent_name', 'direct_count', 'total_count', 'total_value'],
  },
  'asset-types': {
    columns: ['category_name', 'parent_name', 'assets_count', 'total_quantity', 'total_value'],
    defaults: ['category_name', 'parent_name', 'assets_count', 'total_quantity', 'total_value'],
  },
  duplicates: {
    columns: [
      'group_no', 'reason', 'base_asset_code', 'name', 'serial_number', 'barcode', 'category_name', 'location_name',
      'employee_name', 'status_name', 'purchase_price',
    ],
    defaults: ['group_no', 'reason', 'base_asset_code', 'name', 'serial_number', 'category_name', 'location_name', 'employee_name'],
  },
  'inventory-form': {
    columns: [
      'row_no', 'base_asset_code', 'name', 'category_name', 'location_name', 'expected_location_name',
      'expected_employee_name', 'expected_status_name', 'expected_quantity', 'actual_location_name',
      'actual_employee_name', 'actual_status_name', 'actual_quantity', 'checked', 'notes',
    ],
    defaults: [
      'row_no', 'base_asset_code', 'name', 'expected_location_name', 'expected_status_name',
      'expected_quantity', 'actual_location_name', 'actual_status_name', 'actual_quantity', 'checked', 'notes',
    ],
  },
  'employee-custody': {
    columns: [
      'row_no', 'base_asset_code', 'name', 'category_name', 'status_name', 'location_name', 'quantity',
      'purchase_price', 'serial_number', 'barcode', 'reference_number', 'custody_date', 'employee_code',
      'department', 'job_title', 'purchase_date', 'notes',
    ],
    defaults: [
      'row_no', 'base_asset_code', 'name', 'category_name', 'status_name', 'location_name', 'quantity',
      'purchase_price', 'serial_number', 'custody_date',
    ],
  },
  'dq-duplicate-ids': {
    columns: [
      'group_no', 'issue', 'base_asset_code', 'name', 'serial_number', 'barcode', 'category_name', 'location_name',
      'employee_name', 'status_name', 'purchase_price',
    ],
    defaults: ['group_no', 'issue', 'base_asset_code', 'name', 'serial_number', 'barcode', 'category_name', 'location_name'],
  },
  'dq-missing-fields': {
    columns: [
      'issue', 'base_asset_code', 'name', 'serial_number', 'barcode', 'category_name', 'location_name',
      'status_name', 'employee_name', 'quantity', 'purchase_price', 'purchase_date',
    ],
    defaults: [
      'issue', 'base_asset_code', 'name', 'serial_number', 'barcode', 'category_name', 'location_name',
      'status_name', 'employee_name', 'purchase_price', 'purchase_date',
    ],
  },
  'dq-naming': {
    columns: ['group_no', 'issue', 'base_asset_code', 'name', 'category_name', 'location_name', 'status_name'],
    defaults: ['group_no', 'issue', 'base_asset_code', 'name', 'category_name', 'location_name'],
  },
  'dq-anomalies': {
    columns: ['issue', 'base_asset_code', 'name', 'category_name', 'location_name', 'quantity', 'purchase_price', 'purchase_date'],
    defaults: ['issue', 'base_asset_code', 'name', 'category_name', 'quantity', 'purchase_price', 'purchase_date'],
  },
  'dq-stale': {
    columns: [
      'issue', 'base_asset_code', 'name', 'category_name', 'location_name', 'employee_name', 'last_seen',
      'last_seen_source', 'days_since',
    ],
    defaults: ['issue', 'base_asset_code', 'name', 'category_name', 'location_name', 'employee_name', 'last_seen', 'days_since'],
  },
  'dq-movements': {
    columns: [
      'group_no', 'issue', 'asset_code', 'asset_name', 'movement_type', 'from_location_name', 'to_location_name',
      'performed_by_name', 'created_at',
    ],
    defaults: [
      'group_no', 'issue', 'asset_code', 'asset_name', 'movement_type', 'from_location_name', 'to_location_name',
      'performed_by_name', 'created_at',
    ],
  },
  movements: {
    columns: [
      'asset_code', 'asset_name', 'movement_type', 'status', 'from_location_name', 'to_location_name',
      'from_employee_name', 'to_employee_name', 'from_status_name', 'to_status_name', 'performed_by_name',
      'created_at', 'approved_at', 'reason',
    ],
    defaults: [
      'asset_code', 'asset_name', 'movement_type', 'status', 'from_location_name', 'to_location_name',
      'to_employee_name', 'created_at',
    ],
  },
  inventory: {
    columns: [
      'record_id', 'cycle_id', 'asset_code', 'asset_name', 'expected_quantity', 'actual_quantity', 'expected_location_path', 'actual_location_path',
      'expected_employee_name', 'actual_employee_name', 'expected_status_name', 'actual_status_name', 'result', 'inventory_date', 'notes',
    ],
    defaults: [
      'asset_code', 'asset_name', 'expected_quantity', 'actual_quantity', 'expected_location_path',
      'actual_location_path', 'result', 'notes',
    ],
  },
  audit: {
    columns: ['id', 'created_at', 'action_type', 'entity', 'entity_id', 'user_name', 'ip_address', 'metadata'],
    defaults: ['created_at', 'action_type', 'entity', 'user_name', 'metadata'],
  },
  // The dashboard export flattens analytics into these three columns, so it can
  // use the same per-report widths/heights/fonts as every other table.
  dashboard: {
    columns: ['section', 'metric', 'value'],
    defaults: ['section', 'metric', 'value'],
  },
};

/** Resources the designer can configure, in display order. */
export const DESIGNABLE_RESOURCES = Object.keys(REPORT_CATALOG) as ExportResource[];

export function isDesignableResource(value: string): value is ExportResource {
  return Object.prototype.hasOwnProperty.call(REPORT_CATALOG, value);
}

/** Columns for a report: the saved selection (kept in catalog order checks only), else the defaults. */
export function defaultColumnsFor(resource: ExportResource, saved?: string[]): string[] | undefined {
  const entry = REPORT_CATALOG[resource];
  if (!entry) return undefined;
  const valid = (saved ?? []).filter((key) => entry.columns.includes(key));
  return valid.length > 0 ? valid : entry.defaults;
}
