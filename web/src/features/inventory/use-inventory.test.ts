import { describe, expect, it } from 'vitest';
import { InventoryRecordRow } from './api';
import { CachedInventoryRecord, StoredInventorySnapshot } from './offline-store';
import { mergeStoredRecords } from './use-inventory';

const serverRecord: InventoryRecordRow = {
  id: 'record-1',
  cycle_id: 'cycle-1',
  asset_id: 'asset-1',
  expected_location_id: 'loc-a',
  expected_quantity: 1,
  expected_status_id: 'status-good',
  expected_employee_id: null,
  actual_location_id: 'loc-a',
  actual_quantity: 1,
  actual_status_id: 'status-good',
  actual_employee_id: null,
  inventory_date: '2026-12-04',
  is_verified: false,
  notes: null,
  result: 'matched',
  updated_at: '2026-12-04T10:00:00.000Z',
};

function snapshotWith(
  patch: Partial<CachedInventoryRecord>,
  sync_state: CachedInventoryRecord['sync_state'],
): StoredInventorySnapshot {
  return {
    cycle: { id: 'cycle-1', year: 2026 } as StoredInventorySnapshot['cycle'],
    cycle_id: 'cycle-1',
    downloaded_at: '2026-12-04T09:00:00.000Z',
    records: [{
      record_id: serverRecord.id,
      asset_id: serverRecord.asset_id,
      asset_code: '2026-0001',
      asset_name: 'Laptop',
      expected_location_id: serverRecord.expected_location_id,
      expected_location: 'HQ',
      expected_location_path: 'hq',
      actual_location_id: serverRecord.expected_location_id,
      actual_location: 'HQ',
      expected_quantity: serverRecord.expected_quantity,
      actual_quantity: null,
      expected_status_id: serverRecord.expected_status_id,
      actual_status_id: null,
      expected_employee_id: null,
      actual_employee_id: null,
      result: 'not_inventoried',
      inventory_date: null,
      notes: null,
      is_verified: false,
      updated_at: '2026-12-04T09:00:00.000Z',
      local_updated_at: null,
      sync_state,
      ...patch,
    }],
  };
}

describe('mergeStoredRecords', () => {
  it('ignores a downloaded snapshot after its rows are synced', () => {
    const snapshot = snapshotWith({}, 'synced');
    const merged = mergeStoredRecords('cycle-1', [serverRecord], snapshot);
    expect(merged[0].actual_quantity).toBe(1);
    expect(merged[0].result).toBe('matched');
    expect(merged[0].sync_state).toBeUndefined();
  });

  it('overlays a pending local count and derives the result', () => {
    const snapshot = snapshotWith({ actual_quantity: 0, sync_state: 'pending' }, 'pending');
    const merged = mergeStoredRecords('cycle-1', [serverRecord], snapshot);
    expect(merged[0].actual_quantity).toBe(0);
    expect(merged[0].result).toBe('missing');
    expect(merged[0].sync_state).toBe('pending');
  });

  it('overlays a conflict so the collector can see the unsynced value', () => {
    const snapshot = snapshotWith(
      { actual_quantity: 1, actual_location_id: 'loc-b', sync_state: 'conflict' },
      'conflict',
    );
    const merged = mergeStoredRecords('cycle-1', [serverRecord], snapshot);
    expect(merged[0].actual_quantity).toBe(1);
    expect(merged[0].actual_location_id).toBe('loc-b');
    expect(merged[0].result).toBe('transferred');
    expect(merged[0].sync_state).toBe('conflict');
  });
});
