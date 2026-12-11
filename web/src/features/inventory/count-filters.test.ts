import { describe, expect, it } from 'vitest';
import { InventoryRecordRow } from './api';
import {
  countTabCounts,
  filterCountRecords,
  matchesCountFilters,
  recordHaystack,
  sortCountRecords,
  CountFilterState,
} from './count-filters';

function row(overrides: Partial<InventoryRecordRow>): InventoryRecordRow {
  return {
    id: 'record-1',
    cycle_id: 'cycle-1',
    asset_id: 'asset-1',
    expected_location_id: 'loc-1',
    expected_quantity: 1,
    expected_status_id: 'status-good',
    expected_employee_id: 'emp-1',
    actual_location_id: null,
    actual_quantity: null,
    actual_status_id: null,
    actual_employee_id: null,
    inventory_date: null,
    is_verified: false,
    notes: null,
    result: 'not_inventoried',
    added_during_cycle: false,
    _assetName: 'Laptop X4',
    _assetCode: '2026-0001',
    _categoryId: 'cat-it',
    _categoryName: 'IT / Laptops',
    _subTypeId: 'sub-laptop',
    _subTypeName: 'Laptops',
    _expectedLocation: 'HQ / Floor 1',
    _actualLocation: null,
    _expectedStatus: 'Good',
    _actualStatus: null,
    _expectedEmployee: 'Sara',
    _actualEmployee: null,
    _serialNumber: 'SN-123',
    _barcode: 'BC-456',
    _referenceNumber: 'REF-789',
    ...overrides,
  };
}

const emptyFilters: CountFilterState = {
  query: '',
  locationIds: null,
  categoryId: null,
  statusId: null,
  employeeId: null,
};

describe('count station filters', () => {
  it('builds a searchable haystack from names, identifiers, category and holder', () => {
    const haystack = recordHaystack(row({}));
    expect(haystack).toContain('laptop x4');
    expect(haystack).toContain('2026-0001');
    expect(haystack).toContain('it / laptops');
    expect(haystack).toContain('hq / floor 1');
    expect(haystack).toContain('sara');
    expect(haystack).toContain('sn-123');
  });

  it('matches a category through either the category or the sub-type', () => {
    expect(matchesCountFilters(row({}), { ...emptyFilters, categoryId: 'cat-it' })).toBe(true);
    expect(matchesCountFilters(row({}), { ...emptyFilters, categoryId: 'sub-laptop' })).toBe(true);
    expect(matchesCountFilters(row({}), { ...emptyFilters, categoryId: 'cat-other' })).toBe(false);
  });

  it('filters by expected or actual status and employee', () => {
    const counted = row({ result: 'matched', actual_quantity: 1, actual_status_id: 'status-repair', actual_employee_id: 'emp-2' });
    expect(matchesCountFilters(counted, { ...emptyFilters, statusId: 'status-repair' })).toBe(true);
    expect(matchesCountFilters(counted, { ...emptyFilters, employeeId: 'emp-2' })).toBe(true);
    expect(matchesCountFilters(counted, { ...emptyFilters, employeeId: 'emp-3' })).toBe(false);
  });

  it('respects the location subtree set and free text together', () => {
    expect(matchesCountFilters(row({}), { ...emptyFilters, locationIds: new Set(['loc-1']), query: 'laptop' })).toBe(true);
    expect(matchesCountFilters(row({}), { ...emptyFilters, locationIds: new Set(['loc-2']), query: 'laptop' })).toBe(false);
    expect(matchesCountFilters(row({}), { ...emptyFilters, query: 'not-there' })).toBe(false);
  });

  it('separates uncounted, variance and added tabs', () => {
    const records = [
      row({ id: 'a', result: 'not_inventoried' }),
      row({ id: 'b', result: 'missing', actual_quantity: 0 }),
      row({ id: 'c', result: 'surplus', actual_quantity: 2, added_during_cycle: true }),
      row({ id: 'd', result: 'matched', actual_quantity: 1 }),
    ];
    expect(filterCountRecords(records, emptyFilters, 'all')).toHaveLength(4);
    expect(filterCountRecords(records, emptyFilters, 'uncounted').map((r) => r.id)).toEqual(['a']);
    expect(filterCountRecords(records, emptyFilters, 'variances').map((r) => r.id)).toEqual(['b', 'c']);
    expect(filterCountRecords(records, emptyFilters, 'added').map((r) => r.id)).toEqual(['c']);
    expect(countTabCounts(records, emptyFilters)).toEqual({ all: 4, uncounted: 1, variances: 2, added: 1 });
  });

  it('sorts uncounted and discrepancies before matched rows', () => {
    const records = [
      row({ id: 'matched', result: 'matched', actual_quantity: 1 }),
      row({ id: 'missing', result: 'missing', actual_quantity: 0 }),
      row({ id: 'uncounted', result: 'not_inventoried' }),
      row({ id: 'surplus', result: 'surplus', actual_quantity: 2 }),
    ];
    expect(sortCountRecords(records).map((r) => r.id)).toEqual(['uncounted', 'missing', 'surplus', 'matched']);
  });
});
