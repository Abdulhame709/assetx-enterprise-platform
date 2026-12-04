/**
 * Desktop count station filters.
 *
 * Kept as pure functions so the dense desktop workspace can filter thousands of
 * snapshot rows locally (instant, offline-friendly) and be unit tested without
 * mounting the page.
 */
import { InventoryRecordRow, InventoryResult } from './api';

export type CountTab = 'all' | 'uncounted' | 'variances' | 'added';

export interface CountFilterState {
  query: string;
  locationIds: Set<string> | null;
  categoryId: string | null;
  statusId: string | null;
  employeeId: string | null;
}

const VARIANCE_RESULTS: ReadonlySet<InventoryResult> = new Set([
  'deficit',
  'surplus',
  'transferred',
  'missing',
]);

/** What a user can type to find a row: asset, identifiers, category, place, holder. */
export function recordHaystack(record: InventoryRecordRow): string {
  return [
    record._assetName,
    record._assetCode,
    record._categoryName,
    record._subTypeName,
    record._expectedLocation,
    record._actualLocation,
    record._expectedStatus,
    record._actualStatus,
    record._expectedEmployee,
    record._actualEmployee,
    record._serialNumber,
    record._barcode,
    record._referenceNumber,
    record.notes,
  ]
    .filter((value): value is string => typeof value === 'string' && value.trim() !== '')
    .join(' ')
    .toLowerCase();
}

export function matchesCountFilters(record: InventoryRecordRow, filters: CountFilterState): boolean {
  if (filters.locationIds && (!record.expected_location_id || !filters.locationIds.has(record.expected_location_id))) {
    return false;
  }
  if (filters.categoryId && record._categoryId !== filters.categoryId && record._subTypeId !== filters.categoryId) {
    return false;
  }
  if (filters.statusId && record.expected_status_id !== filters.statusId && record.actual_status_id !== filters.statusId) {
    return false;
  }
  if (filters.employeeId && record.expected_employee_id !== filters.employeeId && record.actual_employee_id !== filters.employeeId) {
    return false;
  }
  const query = filters.query.trim().toLowerCase();
  if (query && !recordHaystack(record).includes(query)) return false;
  return true;
}

export function matchesCountTab(record: InventoryRecordRow, tab: CountTab): boolean {
  if (tab === 'uncounted') return record.actual_quantity == null;
  if (tab === 'variances') return VARIANCE_RESULTS.has(record.result);
  if (tab === 'added') return record.added_during_cycle === true;
  return true;
}

export function filterCountRecords(
  records: InventoryRecordRow[],
  filters: CountFilterState,
  tab: CountTab,
): InventoryRecordRow[] {
  return records.filter((record) => matchesCountFilters(record, filters) && matchesCountTab(record, tab));
}

/** Tab counters ignore the tab itself but respect every other filter/search. */
export function countTabCounts(records: InventoryRecordRow[], filters: CountFilterState): Record<CountTab, number> {
  const matching = records.filter((record) => matchesCountFilters(record, filters));
  return {
    all: matching.length,
    uncounted: matching.filter((record) => matchesCountTab(record, 'uncounted')).length,
    variances: matching.filter((record) => matchesCountTab(record, 'variances')).length,
    added: matching.filter((record) => matchesCountTab(record, 'added')).length,
  };
}

const RESULT_PRIORITY: Record<InventoryResult, number> = {
  not_inventoried: 0,
  missing: 1,
  transferred: 2,
  deficit: 3,
  surplus: 4,
  matched: 5,
};

/** Uncounted first, then discrepancies, then matched; stable within groups. */
export function sortCountRecords(records: InventoryRecordRow[]): InventoryRecordRow[] {
  return [...records].sort((left, right) => {
    const byResult = RESULT_PRIORITY[left.result] - RESULT_PRIORITY[right.result];
    if (byResult !== 0) return byResult;
    const byLocation = (left._expectedLocation ?? '').localeCompare(right._expectedLocation ?? '');
    if (byLocation !== 0) return byLocation;
    return (left._assetName ?? '').localeCompare(right._assetName ?? '');
  });
}
