'use client';

import { useAsync, AsyncState } from '@/lib/use-async';
import {
  getCycles,
  getSummary,
  getCycle,
  getRecords,
  getInventoryLookups,
  getLocationSuggestions,
  getCycleLocations,
  enrichRecords,
  InventoryCycle,
  CycleSummary,
  InventoryRecordRow,
  InventoryLookups,
  InventoryLocationProgress,
  LocationInventorySuggestion,
  InventoryResult,
} from './api';
import { getStoredSnapshot, StoredInventorySnapshot } from './offline-store';

/** Cycle + its computed summary for list rows. */
export interface CycleWithSummary {
  cycle: InventoryCycle;
  summary: CycleSummary | null;
}

/** Load all cycles with their summaries (parallel; failures degrade, never hide the cycle). */
export function useCycles(): AsyncState<CycleWithSummary[]> {
  return useAsync<CycleWithSummary[]>(
    async () => {
      const cycles = await getCycles();
      const summaries = await Promise.all(
        cycles.map((c) => getSummary(c.id).catch(() => null)),
      );
      return cycles.map((cycle, i) => ({ cycle, summary: summaries[i] ?? null }));
    },
    [],
    { isEmpty: (d) => d.length === 0 },
  );
}

export interface CycleDetailData {
  cycle: InventoryCycle;
  summary: CycleSummary | null;
  records: InventoryRecordRow[];
  lookups: InventoryLookups;
  locationSuggestions: LocationInventorySuggestion[];
  locations: InventoryLocationProgress[];
  unassignedLocations: number;
}

/** Match the database view's result classification for a locally changed row. */
export function deriveLocalResult(
  expectedQuantity: number | null,
  actualQuantity: number | null,
  expectedLocationId: string | null,
  actualLocationId: string | null,
): InventoryResult {
  if (actualQuantity == null) return 'not_inventoried';
  if (actualQuantity === 0) return 'missing';
  if (expectedQuantity != null && actualQuantity < expectedQuantity) return 'deficit';
  if (expectedQuantity != null && actualQuantity > expectedQuantity) return 'surplus';
  if (actualLocationId !== expectedLocationId) return 'transferred';
  return 'matched';
}

/**
 * Overlay only unsynced local changes; server data stays authoritative after sync.
 * A downloaded snapshot is stale by design, so applying its `synced` rows would
 * hide counts saved from this or another device after the download.
 */
export function mergeStoredRecords(
  id: string,
  records: InventoryRecordRow[],
  snapshot: StoredInventorySnapshot | null = getStoredSnapshot(id),
): InventoryRecordRow[] {
  if (!snapshot) return records;
  const byId = new Map(snapshot.records.map((record) => [record.record_id, record]));
  return records.map((record) => {
    const local = byId.get(record.id);
    if (!local || (local.sync_state !== 'pending' && local.sync_state !== 'conflict')) return record;
    return {
      ...record,
      actual_location_id: local.actual_location_id,
      actual_quantity: local.actual_quantity,
      actual_status_id: local.actual_status_id,
      actual_employee_id: local.actual_employee_id,
      inventory_date: local.inventory_date,
      notes: local.notes,
      is_verified: local.is_verified,
      result: deriveLocalResult(
        record.expected_quantity,
        local.actual_quantity,
        record.expected_location_id,
        local.actual_location_id,
      ),
      updated_at: local.updated_at,
      sync_state: local.sync_state,
    };
  });
}

/** Full cycle detail: cycle + summary + enriched records + reference lookups. */
export function useCycleDetail(id: string): AsyncState<CycleDetailData> {
  return useAsync<CycleDetailData>(
    async () => {
      const [cycle, summary, records, lookups, locationSuggestions, locationProgress] = await Promise.all([
        getCycle(id),
        getSummary(id).catch(() => null),
        getRecords(id),
        getInventoryLookups(),
        getLocationSuggestions(id).catch(() => []),
        getCycleLocations(id).catch(() => ({ locations: [], unassigned: 0 })),
      ]);
      if (!cycle) throw new Error('CYCLE_NOT_FOUND');
      const mergedRecords = mergeStoredRecords(id, records);
      return {
        cycle,
        summary,
        records: enrichRecords(mergedRecords, lookups),
        lookups,
        locationSuggestions,
        locations: locationProgress.locations,
        unassignedLocations: locationProgress.unassigned,
      };
    },
    [id],
  );
}
