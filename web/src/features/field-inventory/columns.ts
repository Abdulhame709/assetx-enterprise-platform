/**
 * The inventory-form column catalog, mirroring the backend report catalog.
 * The plan stores the columns it hides; the default plan prints exactly the
 * same eleven columns the inventory form prints today.
 */
export interface InventoryFormColumn {
  key: string;
  /** Existing Reports column label key (ar/en), shared with the Reports page. */
  labelKey: string;
}

export const INVENTORY_FORM_COLUMNS: InventoryFormColumn[] = [
  { key: 'row_no', labelKey: 'module.reportsColumnRowNo' },
  { key: 'base_asset_code', labelKey: 'module.reportsColumnCode' },
  { key: 'name', labelKey: 'module.reportsColumnName' },
  { key: 'category_name', labelKey: 'module.reportsColumnCategory' },
  { key: 'location_name', labelKey: 'module.reportsColumnLocation' },
  { key: 'expected_location_name', labelKey: 'module.reportsColumnExpectedLocationPath' },
  { key: 'expected_employee_name', labelKey: 'module.reportsColumnExpectedEmployee' },
  { key: 'expected_status_name', labelKey: 'module.reportsColumnExpectedStatus' },
  { key: 'expected_quantity', labelKey: 'module.reportsColumnExpectedQuantity' },
  { key: 'actual_location_name', labelKey: 'module.reportsColumnActualLocationPath' },
  { key: 'actual_employee_name', labelKey: 'module.reportsColumnActualEmployee' },
  { key: 'actual_status_name', labelKey: 'module.reportsColumnActualStatus' },
  { key: 'actual_quantity', labelKey: 'module.reportsColumnActualQuantity' },
  { key: 'checked', labelKey: 'module.reportsColumnChecked' },
  { key: 'notes', labelKey: 'module.reportsColumnNotes' },
];

/** What the current printed inventory form shows. */
export const INVENTORY_FORM_DEFAULT_KEYS = [
  'row_no', 'base_asset_code', 'name', 'expected_location_name', 'expected_status_name',
  'expected_quantity', 'actual_location_name', 'actual_status_name', 'actual_quantity', 'checked', 'notes',
];

/** Columns hidden by default so a new plan matches today's form. */
export const INVENTORY_FORM_DEFAULT_HIDDEN = INVENTORY_FORM_COLUMNS
  .map((column) => column.key)
  .filter((key) => !INVENTORY_FORM_DEFAULT_KEYS.includes(key));

/** Visible columns, in catalog order, for the preview/print request. */
export function visibleColumns(hidden: string[]) {
  const hiddenSet = new Set(hidden);
  return INVENTORY_FORM_COLUMNS
    .filter((column) => !hiddenSet.has(column.key))
    .map((column, order) => ({ key: column.key, label: '', order }));
}
