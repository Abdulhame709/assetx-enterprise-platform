import { DataImportResource } from './asset-import-api';

export const IMPORT_RESOURCE_COLUMNS: Record<DataImportResource, Array<{ key: string; labelKey: string }>> = {
  assets: [
    { key: 'name', labelKey: 'common.name' }, { key: 'category', labelKey: 'common.type' }, { key: 'location', labelKey: 'common.location' }, { key: 'status', labelKey: 'common.status' }, { key: 'quantity', labelKey: 'common.quantity' },
  ],
  locations: [
    { key: 'name', labelKey: 'common.name' }, { key: 'parent', labelKey: 'importData.parentLocation' },
    { key: 'location_type', labelKey: 'importData.locationType' },
    { key: 'responsible_person', labelKey: 'locationForm.responsiblePerson' },
    { key: 'contact_info', labelKey: 'locationForm.contactInfo' },
    { key: 'description', labelKey: 'common.description' },
  ],
  categories: [{ key: 'name', labelKey: 'common.name' }, { key: 'parent', labelKey: 'importData.parentCategory' }, { key: 'code', labelKey: 'importData.code' }],
  statuses: [{ key: 'name', labelKey: 'common.name' }, { key: 'color', labelKey: 'importData.color' }, { key: 'code', labelKey: 'importData.code' }, { key: 'description', labelKey: 'common.description' }],
  employees: [
    { key: 'name', labelKey: 'employees.name' }, { key: 'department', labelKey: 'employees.department' },
    { key: 'phone', labelKey: 'importData.phone' }, { key: 'email', labelKey: 'importData.email' },
    { key: 'job_title', labelKey: 'employees.jobTitle' }, { key: 'employee_code', labelKey: 'employees.employeeCode' },
  ],
};

export const IMPORT_RESOURCE_LABELS: Record<DataImportResource, string> = {
  assets: 'importData.resourceAssets', locations: 'importData.resourceLocations', categories: 'importData.resourceCategories', statuses: 'importData.resourceStatuses', employees: 'importData.resourceEmployees',
};

/** Maps backend issue fields to human labels; unknown fields fall back to the raw key. */
export const IMPORT_FIELD_LABELS: Record<string, string> = {
  name: 'common.name', category: 'common.type', location: 'common.location', status: 'common.status',
  quantity: 'common.quantity', purchase_price: 'importData.purchasePrice', purchase_date: 'importData.purchaseDate',
  employee: 'importData.employee', model: 'importData.model', notes: 'importData.notes', identifier: 'importData.identifier',
  parent: 'importData.parent', color: 'importData.color', email: 'importData.email', phone: 'importData.phone',
  department: 'employees.department', location_type: 'importData.locationType',
  responsible_person: 'locationForm.responsiblePerson', contact_info: 'locationForm.contactInfo',
  job_title: 'employees.jobTitle', employee_code: 'employees.employeeCode',
  code: 'importData.code', description: 'common.description',
};
