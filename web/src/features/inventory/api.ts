/**
 * Inventory feature API — real contract with the NestJS inventory module.
 * Reference: backend InventoryController · RecordService/CycleService/InventoryResultService
 * States come from schema enums:
 *   cycle_status:     new → in_progress → closed (BR-INV-002 terminal)
 *   inventory_result: matched/deficit/surplus/transferred/missing/not_inventoried (computed, ADL-006)
 */
import { http } from '@/lib/api/client';
import { getStatuses, getEmployees, ReferenceEmployee, ReferenceStatus } from '@/features/reference/api';
import { getLocations } from '@/features/locations/api';
import { getCategories } from '@/features/assets/api';

// ---------------------------------------------------------------------------
// Types (mirror backend entities; names resolved at mapper level, never in pages)
// ---------------------------------------------------------------------------

export type CycleStatus = 'new' | 'in_progress' | 'closed';
export type InventoryResult = 'matched' | 'deficit' | 'surplus' | 'transferred' | 'missing' | 'not_inventoried';

export interface InventoryCycle {
  id: string;
  year: number;
  status: CycleStatus;
  start_date: string | null;
  end_date: string | null;
  created_at: string;
  /** Persisted snapshot scope; used to pre-select the count station location. */
  scope_location_id?: string | null;
  scope_category_id?: string | null;
  scope_all?: boolean;
  include_descendants?: boolean;
}

export interface CycleSummary {
  cycle_id: string;
  status: CycleStatus;
  expected_assets: number;
  inventoried: number;
  found: number;        // matched
  missing: number;
  extra: number;        // surplus
  deficit: number;
  transferred: number;
  not_inventoried: number;
  variance: number;     // found - expected
  completion: number;   // % inventoried
}

export interface MobileInventorySnapshotRecord {
  record_id: string;
  asset_id: string;
  asset_code: string;
  asset_name: string;
  expected_location_id: string | null;
  expected_location: string | null;
  expected_location_path: string | null;
  actual_location_id: string | null;
  actual_location: string | null;
  expected_quantity: number | null;
  actual_quantity: number | null;
  expected_status_id: string | null;
  actual_status_id: string | null;
  expected_employee_id: string | null;
  actual_employee_id: string | null;
  result: InventoryResult;
  inventory_date: string | null;
  notes: string | null;
  is_verified: boolean;
  updated_at: string | null;
}

export interface MobileInventorySnapshot {
  cycle: InventoryCycle;
  records: MobileInventorySnapshotRecord[];
}

export interface LocationInventorySuggestion {
  record_id: string;
  asset_id: string;
  asset_code: string;
  asset_name: string;
  expected_location: string | null;
  actual_location: string | null;
  expected_quantity: number | null;
  actual_quantity: number | null;
  riskScore: number;
  riskLevel: 'medium' | 'high';
  reasonCodes: Array<'LOCATION_MISMATCH' | 'QUANTITY_VARIANCE' | 'LOCATION_UNRESOLVED'>;
  recommendedAction: 'review_location' | 'confirm_transfer';
  requiresHumanConfirmation: true;
}

/** Counting progress for one expected location in a cycle. */
export interface InventoryLocationProgress {
  id: string;
  name: string;
  /** Materialized path used to resolve descendants client-side. */
  path: string;
  full_path: string;
  level_number: number;
  expected: number;
  counted: number;
  uncounted: number;
  transferred: number;
}

export interface DuplicateCandidate {
  asset_id: string;
  asset_name: string;
  asset_code: string;
  location: string | null;
  similarity: number;
  reasons: Array<'identifier_match' | 'name_similarity'>;
}

export interface DuplicateGroup {
  record_id: string;
  asset_id: string;
  asset_name: string;
  asset_code: string;
  candidates: DuplicateCandidate[];
}

/** L1 report assistance for a cycle (deterministic or LLM-rephrased). */
export interface InventoryInsight {
  cycle_id: string;
  source: 'llm' | 'deterministic';
  provider: string;
  model: string | null;
  summary: string;
  key_findings: string[];
  warnings: string[];
  top_locations: Array<{
    location: string;
    expected: number;
    counted: number;
    uncounted: number;
    transferred: number;
  }>;
  confidence: number;
  evidence: string[];
  generated_at: string;
}

export interface TransferProposal {
  id: string;
  asset_id: string;
  movement_type: string;
  from_location_id: string | null;
  to_location_id: string | null;
  status: string;
  reason: string | null;
  inventory_cycle_id: string | null;
  inventory_record_id: string | null;
  created_at: string;
}

export interface InventoryRecordRow {
  id: string;
  cycle_id: string;
  asset_id: string;
  expected_location_id: string | null;
  expected_quantity: number | null;
  expected_status_id: string | null;
  expected_employee_id: string | null;
  actual_location_id: string | null;
  actual_quantity: number | null;
  actual_status_id: string | null;
  actual_employee_id: string | null;
  inventory_date: string | null;
  is_verified: boolean;
  notes: string | null;
  result: InventoryResult;
  /** Linked after the snapshot (new asset found on site). */
  added_during_cycle?: boolean;
  updated_at?: string | null;
  sync_state?: 'synced' | 'pending' | 'conflict';
  // resolved display fields (mapper enrichment)
  _assetName?: string;
  _assetCode?: string;
  _categoryId?: string | null;
  _categoryName?: string | null;
  _subTypeId?: string | null;
  _subTypeName?: string | null;
  _expectedLocation?: string | null;
  _expectedStatus?: string | null;
  _expectedEmployee?: string | null;
  _actualLocation?: string | null;
  _actualStatus?: string | null;
  _actualEmployee?: string | null;
  /** Extra searchable identifiers from the asset master. */
  _serialNumber?: string | null;
  _barcode?: string | null;
  _referenceNumber?: string | null;
}

// ---------------------------------------------------------------------------
// Mapping helpers
// ---------------------------------------------------------------------------

function asArray(raw: unknown): Record<string, unknown>[] {
  if (Array.isArray(raw)) return raw as Record<string, unknown>[];
  const o = raw as { items?: unknown[]; data?: unknown[] } | null;
  const list = o?.items ?? o?.data ?? [];
  return Array.isArray(list) ? (list as Record<string, unknown>[]) : [];
}

function toNumber(v: unknown, d = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
}

export function mapCycle(raw: unknown): InventoryCycle | null {
  const r = raw as Record<string, unknown>;
  if (!r?.id) return null;
  return {
    id: String(r.id),
    year: toNumber(r.year),
    status: String(r.status ?? 'new') as CycleStatus,
    start_date: r.start_date != null ? String(r.start_date) : null,
    end_date: r.end_date != null ? String(r.end_date) : null,
    created_at: String(r.created_at ?? ''),
    scope_location_id: r.scope_location_id != null ? String(r.scope_location_id) : null,
    scope_category_id: r.scope_category_id != null ? String(r.scope_category_id) : null,
    scope_all: r.scope_all === true,
    include_descendants: r.include_descendants !== false,
  };
}

export function mapSummary(raw: unknown): CycleSummary | null {
  const r = raw as Record<string, unknown>;
  if (!r?.cycle_id) return null;
  return {
    cycle_id: String(r.cycle_id),
    status: String(r.status ?? 'new') as CycleStatus,
    expected_assets: toNumber(r.expected_assets),
    inventoried: toNumber(r.inventoried),
    found: toNumber(r.found),
    missing: toNumber(r.missing),
    extra: toNumber(r.extra),
    deficit: toNumber(r.deficit),
    transferred: toNumber(r.transferred),
    not_inventoried: toNumber(r.not_inventoried),
    variance: toNumber(r.variance),
    completion: toNumber(r.completion),
  };
}

export function mapRecord(raw: unknown): InventoryRecordRow | null {
  const r = raw as Record<string, unknown>;
  if (!r?.id) return null;
  return {
    id: String(r.id),
    cycle_id: String(r.cycle_id ?? ''),
    asset_id: String(r.asset_id ?? ''),
    expected_location_id: r.expected_location_id != null ? String(r.expected_location_id) : null,
    expected_quantity: r.expected_quantity != null ? toNumber(r.expected_quantity) : null,
    expected_status_id: r.expected_status_id != null ? String(r.expected_status_id) : null,
    expected_employee_id: r.expected_employee_id != null ? String(r.expected_employee_id) : null,
    actual_location_id: r.actual_location_id != null ? String(r.actual_location_id) : null,
    actual_quantity: r.actual_quantity != null ? toNumber(r.actual_quantity) : null,
    actual_status_id: r.actual_status_id != null ? String(r.actual_status_id) : null,
    actual_employee_id: r.actual_employee_id != null ? String(r.actual_employee_id) : null,
    inventory_date: r.inventory_date != null ? String(r.inventory_date) : null,
    is_verified: r.is_verified === true,
    notes: r.notes != null ? String(r.notes) : null,
    result: String(r.result ?? 'not_inventoried') as InventoryResult,
    added_during_cycle: r.added_during_cycle === true,
    updated_at: r.updated_at != null ? String(r.updated_at) : undefined,
  };
}

// ---------------------------------------------------------------------------
// Cycles
// ---------------------------------------------------------------------------

export async function getCycles(): Promise<InventoryCycle[]> {
  const raw = await http.get<unknown>('/inventory/cycles');
  const rows = asArray(raw).map(mapCycle).filter((c): c is InventoryCycle => c !== null);
  return rows.sort((a, b) => b.year - a.year);
}

export async function getCycle(id: string): Promise<InventoryCycle | null> {
  const raw = await http.get<unknown>(`/inventory/cycles/${id}`);
  return mapCycle(raw);
}

export interface CreateCycleInput {
  year: number;
  scope?: { all?: boolean; location_id?: string | null; category_id?: string | null };
}

export async function createCycle(input: CreateCycleInput): Promise<{ cycle: InventoryCycle; snapshotCount: number }> {
  const raw = await http.post<unknown>('/inventory/cycles', {
    year: input.year,
    scope: input.scope,
  });
  const r = raw as { cycle?: unknown; snapshotCount?: unknown; snapshot_count?: unknown };
  const cycle = mapCycle(r?.cycle);
  if (!cycle) throw new Error('Unexpected server response');
  return { cycle, snapshotCount: toNumber(r.snapshotCount ?? r.snapshot_count) };
}

export async function startCycle(id: string): Promise<InventoryCycle> {
  const raw = await http.patch<unknown>(`/inventory/cycles/${id}/start`, {});
  const cycle = mapCycle(raw);
  if (!cycle) throw new Error('Unexpected server response');
  return cycle;
}

/** Delete a cycle that is not closed (records and sync log go with it). */
export async function deleteCycle(id: string): Promise<void> {
  await http.del(`/inventory/cycles/${id}`);
}

export async function closeCycle(id: string): Promise<InventoryCycle> {
  const raw = await http.patch<unknown>(`/inventory/cycles/${id}/close`, {});
  const cycle = mapCycle(raw);
  if (!cycle) throw new Error('Unexpected server response');
  return cycle;
}

export async function getSummary(cycleId: string): Promise<CycleSummary | null> {
  const raw = await http.get<unknown>(`/inventory/cycles/${cycleId}/summary`);
  return mapSummary(raw);
}

function mapMobileSnapshotRecord(raw: unknown): MobileInventorySnapshotRecord | null {
  const r = raw as Record<string, unknown>;
  if (!r?.record_id) return null;
  return {
    record_id: String(r.record_id),
    asset_id: String(r.asset_id ?? ''),
    asset_code: String(r.asset_code ?? ''),
    asset_name: String(r.asset_name ?? ''),
    expected_location_id: r.expected_location_id != null ? String(r.expected_location_id) : null,
    expected_location: r.expected_location != null ? String(r.expected_location) : null,
    expected_location_path: r.expected_location_path != null ? String(r.expected_location_path) : null,
    actual_location_id: r.actual_location_id != null ? String(r.actual_location_id) : null,
    actual_location: r.actual_location != null ? String(r.actual_location) : null,
    expected_quantity: r.expected_quantity != null ? toNumber(r.expected_quantity) : null,
    actual_quantity: r.actual_quantity != null ? toNumber(r.actual_quantity) : null,
    expected_status_id: r.expected_status_id != null ? String(r.expected_status_id) : null,
    actual_status_id: r.actual_status_id != null ? String(r.actual_status_id) : null,
    expected_employee_id: r.expected_employee_id != null ? String(r.expected_employee_id) : null,
    actual_employee_id: r.actual_employee_id != null ? String(r.actual_employee_id) : null,
    result: String(r.result ?? 'not_inventoried') as InventoryResult,
    inventory_date: r.inventory_date != null ? String(r.inventory_date) : null,
    notes: r.notes != null ? String(r.notes) : null,
    is_verified: r.is_verified === true,
    updated_at: r.updated_at != null ? String(r.updated_at) : null,
  };
}

/** Download the tenant-scoped cycle payload used by a field/mobile client. */
export async function getMobileSnapshot(cycleId: string): Promise<MobileInventorySnapshot> {
  const raw = await http.get<unknown>(`/inventory/cycles/${cycleId}/mobile-snapshot`);
  const payload = raw as { cycle?: unknown; records?: unknown[] } | null;
  const cycle = mapCycle(payload?.cycle);
  if (!cycle) throw new Error('Unexpected server response');
  const records = (payload?.records ?? [])
    .map(mapMobileSnapshotRecord)
    .filter((record): record is MobileInventorySnapshotRecord => record !== null);
  return { cycle, records };
}

export async function getLocationSuggestions(cycleId: string): Promise<LocationInventorySuggestion[]> {
  const raw = await http.get<unknown>(`/inventory/cycles/${cycleId}/location-suggestions`);
  const suggestions = (raw as { suggestions?: unknown[] } | null)?.suggestions ?? [];
  return suggestions.map((value) => {
    const row = value as Record<string, unknown>;
    const riskLevel: LocationInventorySuggestion['riskLevel'] = row.riskLevel === 'high' ? 'high' : 'medium';
    const recommendedAction: LocationInventorySuggestion['recommendedAction'] = row.recommendedAction === 'review_location' ? 'review_location' : 'confirm_transfer';
    return {
      record_id: String(row.record_id ?? ''),
      asset_id: String(row.asset_id ?? ''),
      asset_code: String(row.asset_code ?? ''),
      asset_name: String(row.asset_name ?? ''),
      expected_location: row.expected_location != null ? String(row.expected_location) : null,
      actual_location: row.actual_location != null ? String(row.actual_location) : null,
      expected_quantity: row.expected_quantity != null ? toNumber(row.expected_quantity) : null,
      actual_quantity: row.actual_quantity != null ? toNumber(row.actual_quantity) : null,
      riskScore: toNumber(row.riskScore),
      riskLevel,
      reasonCodes: Array.isArray(row.reasonCodes)
        ? row.reasonCodes.filter((code): code is LocationInventorySuggestion['reasonCodes'][number] => code === 'LOCATION_MISMATCH' || code === 'QUANTITY_VARIANCE' || code === 'LOCATION_UNRESOLVED')
        : [],
      recommendedAction,
      requiresHumanConfirmation: true as const,
    };
  }).filter((suggestion) => suggestion.record_id !== '');
}

/** Expected-location progress list for the location-centric field workflow. */
export async function getCycleLocations(cycleId: string): Promise<{ locations: InventoryLocationProgress[]; unassigned: number }> {
  const raw = await http.get<unknown>(`/inventory/cycles/${cycleId}/locations`);
  const payload = raw as { locations?: unknown[]; unassigned?: unknown } | null;
  const locations = (payload?.locations ?? []).map((value) => {
    const row = value as Record<string, unknown>;
    return {
      id: String(row.id ?? ''),
      name: String(row.name ?? ''),
      path: String(row.path ?? ''),
      full_path: String(row.full_path ?? row.name ?? ''),
      level_number: toNumber(row.level_number),
      expected: toNumber(row.expected),
      counted: toNumber(row.counted),
      uncounted: toNumber(row.uncounted),
      transferred: toNumber(row.transferred),
    };
  }).filter((location) => location.id !== '');
  return { locations, unassigned: toNumber(payload?.unassigned) };
}

/** L1 duplicate/similarity candidates for one asset or a work location. */
export async function getDuplicateCandidates(
  cycleId: string,
  options: { assetId?: string | null; locationId?: string | null; includeChildren?: boolean; threshold?: number } = {},
): Promise<DuplicateGroup[]> {
  const params = new URLSearchParams();
  if (options.assetId) params.set('asset_id', options.assetId);
  if (options.locationId) params.set('location_id', options.locationId);
  if (options.includeChildren === false) params.set('include_children', 'false');
  if (options.threshold != null) params.set('threshold', String(options.threshold));
  const query = params.toString();
  const raw = await http.get<unknown>(`/inventory/cycles/${cycleId}/duplicates${query ? `?${query}` : ''}`);
  return ((raw as { items?: unknown[] } | null)?.items ?? []).map((value) => {
    const row = value as Record<string, unknown>;
    const candidates = (Array.isArray(row.candidates) ? row.candidates : []).map((candidateValue) => {
      const candidate = candidateValue as Record<string, unknown>;
      return {
        asset_id: String(candidate.asset_id ?? ''),
        asset_name: String(candidate.asset_name ?? ''),
        asset_code: String(candidate.asset_code ?? ''),
        location: candidate.location != null ? String(candidate.location) : null,
        similarity: toNumber(candidate.similarity),
        reasons: (Array.isArray(candidate.reasons) ? candidate.reasons : [])
          .filter((reason): reason is DuplicateCandidate['reasons'][number] => reason === 'identifier_match' || reason === 'name_similarity'),
      };
    }).filter((candidate: DuplicateCandidate) => candidate.asset_id !== '');
    return {
      record_id: String(row.record_id ?? ''),
      asset_id: String(row.asset_id ?? ''),
      asset_name: String(row.asset_name ?? ''),
      asset_code: String(row.asset_code ?? ''),
      candidates,
    };
  }).filter((group) => group.record_id !== '' && group.candidates.length > 0);
}

/** Explainable L1 summary of the cycle discrepancies (requires inventory.view + ai.use). */
export async function getCycleInsights(cycleId: string): Promise<InventoryInsight> {
  const raw = await http.get<unknown>(`/inventory/cycles/${cycleId}/insights`);
  const row = raw as Record<string, unknown>;
  return {
    cycle_id: String(row.cycle_id ?? cycleId),
    source: row.source === 'llm' ? 'llm' : 'deterministic',
    provider: String(row.provider ?? 'assetx-rules'),
    model: row.model != null ? String(row.model) : null,
    summary: String(row.summary ?? ''),
    key_findings: Array.isArray(row.key_findings) ? row.key_findings.map(String) : [],
    warnings: Array.isArray(row.warnings) ? row.warnings.map(String) : [],
    top_locations: (Array.isArray(row.top_locations) ? row.top_locations : []).map((value) => {
      const location = value as Record<string, unknown>;
      return {
        location: String(location.location ?? ''),
        expected: toNumber(location.expected),
        counted: toNumber(location.counted),
        uncounted: toNumber(location.uncounted),
        transferred: toNumber(location.transferred),
      };
    }),
    confidence: toNumber(row.confidence, 1),
    evidence: Array.isArray(row.evidence) ? row.evidence.map(String) : [],
    generated_at: String(row.generated_at ?? new Date().toISOString()),
  };
}

/** Human-confirmed transfer proposal linked to the inventory record (pending movement). */
export async function createTransferProposal(recordId: string, reason?: string): Promise<TransferProposal> {
  const raw = await http.post<unknown>(`/inventory/records/${recordId}/transfer-proposal`, reason ? { reason } : {});
  const row = (raw as { movement?: Record<string, unknown> } | null)?.movement ?? (raw as Record<string, unknown>);
  return {
    id: String(row.id ?? ''),
    asset_id: String(row.asset_id ?? ''),
    movement_type: String(row.movement_type ?? 'transfer'),
    from_location_id: row.from_location_id != null ? String(row.from_location_id) : null,
    to_location_id: row.to_location_id != null ? String(row.to_location_id) : null,
    status: String(row.status ?? 'pending'),
    reason: row.reason != null ? String(row.reason) : null,
    inventory_cycle_id: row.inventory_cycle_id != null ? String(row.inventory_cycle_id) : null,
    inventory_record_id: row.inventory_record_id != null ? String(row.inventory_record_id) : null,
    created_at: String(row.created_at ?? ''),
  };
}

// ---------------------------------------------------------------------------
// Records
// ---------------------------------------------------------------------------

export async function getRecords(cycleId: string): Promise<InventoryRecordRow[]> {
  const raw = await http.get<unknown>(`/inventory/cycles/${cycleId}/records`);
  return asArray(raw).map(mapRecord).filter((r): r is InventoryRecordRow => r !== null);
}

export interface InventoryMatchResult {
  query: string;
  total: number;
  records: InventoryRecordRow[];
}

/**
 * Quick match (P1-3): resolve a scanned/typed full code, base code, barcode,
 * serial or reference to the matching snapshot rows, optionally inside one
 * work location and its subtree.
 */
export async function matchInventoryRecord(
  cycleId: string,
  code: string,
  options: { locationId?: string | null; includeChildren?: boolean } = {},
): Promise<InventoryMatchResult> {
  const params = new URLSearchParams({ code });
  if (options.locationId) params.set('location_id', options.locationId);
  params.set('include_children', String(options.includeChildren !== false));
  const raw = await http.get<unknown>(`/inventory/cycles/${cycleId}/records/match?${params}`);
  const payload = (raw ?? {}) as { query?: unknown; total?: unknown; records?: unknown };
  const records = asArray(payload.records)
    .map((row) => mapRecord({ ...row, id: row.record_id ?? row.id }))
    .filter((record): record is InventoryRecordRow => record !== null);
  return {
    query: String(payload.query ?? code),
    total: payload.total != null ? toNumber(payload.total) : records.length,
    records,
  };
}

export interface RecordCountInput {
  actual_quantity: number | null;
  actual_location_id?: string | null;
  actual_status_id?: string | null;
  actual_employee_id?: string | null;
  notes?: string | null;
  /** Field confirmation: also create a pending transfer proposal on sync. */
  propose_transfer?: boolean;
  transfer_reason?: string | null;
}

/** Record the actual count for a snapshot record of this asset (BR-INV flow). */
export async function recordCount(cycleId: string, assetId: string, input: RecordCountInput): Promise<void> {
  await http.post<unknown>(`/inventory/cycles/${cycleId}/records`, { asset_id: assetId, ...input });
}

/** Field-level update of a record (re-count; backend resets is_verified=false). */
export async function updateRecord(recordId: string, input: RecordCountInput): Promise<void> {
  await http.patch<unknown>(`/inventory/records/${recordId}`, input);
}

export interface AttachInventoryAssetInput {
  actual_quantity?: number | null;
  actual_location_id?: string | null;
  actual_status_id?: string | null;
  actual_employee_id?: string | null;
  notes?: string | null;
}

/**
 * Link an active asset that is not in the cycle snapshot. The backend stores it
 * as an expected-0, added-during-cycle record and defaults the actual values
 * from the asset when they are omitted.
 */
export async function attachInventoryAsset(
  cycleId: string,
  assetId: string,
  input: AttachInventoryAssetInput = {},
): Promise<{ record: InventoryRecordRow; created: boolean }> {
  const raw = await http.post<unknown>(`/inventory/cycles/${cycleId}/records/attach`, {
    asset_id: assetId,
    ...input,
  });
  const payload = (raw ?? {}) as { record?: unknown; created?: unknown };
  const record = mapRecord(payload.record);
  if (!record) throw new Error('ATTACH_RESPONSE_INVALID');
  // The insert response is the raw record row (no computed view column). Mirror
  // v_inventory_result so the new row shows the right badge before the reload.
  if (record.actual_quantity != null) {
    const expected = record.expected_quantity ?? 0;
    record.result = record.actual_quantity === 0
      ? 'missing'
      : record.actual_quantity < expected
        ? 'deficit'
        : record.actual_quantity > expected
          ? 'surplus'
          : record.actual_location_id !== record.expected_location_id
            ? 'transferred'
            : 'matched';
  }
  return { record, created: payload.created === true };
}

/** Verify or unverify a record (BR-INV-003: uncounted records cannot be verified). */
export async function verifyRecord(recordId: string, verified: boolean): Promise<void> {
  await http.patch<unknown>(`/inventory/records/${recordId}/verify`, { verified });
}

export interface InventorySyncMutation {
  id: string;
  cycle_id: string;
  record_id: string;
  asset_id: string;
  mode: 'record' | 'update';
  payload: RecordCountInput;
  base_updated_at: string | null;
  queued_at: string;
  attempts: number;
}

export interface InventorySyncResult {
  mutation_id: string;
  record_id: string;
  status: 'synced' | 'conflict' | 'error';
  updated_at?: string;
  code?: string;
}

export async function syncInventoryMutations(
  cycleId: string,
  mutations: InventorySyncMutation[],
): Promise<InventorySyncResult[]> {
  const raw = await http.post<unknown>(`/inventory/cycles/${cycleId}/sync`, {
    mutations: mutations.map((mutation) => ({
      mutation_id: mutation.id,
      record_id: mutation.record_id,
      asset_id: mutation.asset_id,
      mode: mutation.mode,
      base_updated_at: mutation.base_updated_at,
      payload: mutation.payload,
    })),
  });
  const results = (raw as { results?: unknown[] } | null)?.results ?? [];
  return results.map((value) => {
    const row = value as Record<string, unknown>;
    const status: InventorySyncResult['status'] = row.status === 'conflict'
      ? 'conflict'
      : row.status === 'synced' ? 'synced' : 'error';
    return {
      mutation_id: String(row.mutation_id ?? ''),
      record_id: String(row.record_id ?? ''),
      status,
      updated_at: row.updated_at != null ? String(row.updated_at) : undefined,
      code: row.code != null ? String(row.code) : undefined,
    };
  }).filter((result) => result.mutation_id !== '');
}

// ---------------------------------------------------------------------------
// Reference lookups for display resolution
// ---------------------------------------------------------------------------

export interface InventoryAssetMeta {
  name: string;
  code: string;
  categoryId: string | null;
  subTypeId: string | null;
  serial: string | null;
  barcode: string | null;
  reference: string | null;
}

export interface InventoryLookups {
  assets: Map<string, InventoryAssetMeta>;
  categories: Map<string, string>;
  locations: Map<string, string>;
  /** Materialized path per location, for client-side subtree filtering. */
  locationPaths: Map<string, string>;
  statuses: Map<string, ReferenceStatus>;
  employees: Map<string, ReferenceEmployee>;
}

/** A cycle snapshots every active asset, so the name lookup must page through all of them (not just the first page). */
async function getAllAssetRows(): Promise<Record<string, unknown>[]> {
  const pageSize = 500;
  const maxPages = 40;
  const rows: Record<string, unknown>[] = [];
  for (let page = 1; page <= maxPages; page++) {
    const raw = await http.get<unknown>(`/assets?limit=${pageSize}&page=${page}`);
    const items = asArray(raw);
    rows.push(...items);
    const total = Number((raw as { total?: unknown } | null)?.total);
    if (items.length < pageSize || (Number.isFinite(total) && rows.length >= total)) break;
  }
  return rows;
}

export async function getInventoryLookups(): Promise<InventoryLookups> {
  const [assetRows, locations, statuses, employees, categories] = await Promise.all([
    getAllAssetRows(),
    getLocations(),
    getStatuses(),
    getEmployees(),
    // Categories are optional for display; a failure must not hide the cycle.
    getCategories().catch(() => []),
  ]);
  const assets = new Map<string, InventoryAssetMeta>();
  for (const a of assetRows) {
    assets.set(String(a.id), {
      name: String(a.name ?? ''),
      code: String(a.base_asset_code ?? ''),
      categoryId: a.category_id != null ? String(a.category_id) : null,
      subTypeId: a.sub_type_id != null ? String(a.sub_type_id) : null,
      serial: a.serial_number != null ? String(a.serial_number) : null,
      barcode: a.barcode != null ? String(a.barcode) : null,
      reference: a.reference_number != null ? String(a.reference_number) : null,
    });
  }
  return {
    assets,
    categories: new Map(categories.map((c) => [c.value, c.label])),
    locations: new Map(locations.map((l) => [l.id, l.full_path || l.name])),
    locationPaths: new Map(locations.map((l) => [l.id, l.path])),
    statuses: new Map(statuses.map((s) => [s.id, s])),
    employees: new Map(employees.map((e) => [e.id, e])),
  };
}

/** Enrich records with human-readable names (mapper-level, presentation only). */
export function enrichRecords(records: InventoryRecordRow[], lookups: InventoryLookups): InventoryRecordRow[] {
  const st = (id: string | null) => (id ? lookups.statuses.get(id)?.name ?? null : null);
  const emp = (id: string | null) => (id ? lookups.employees.get(id)?.name ?? null : null);
  const loc = (id: string | null) => (id ? lookups.locations.get(id) ?? null : null);
  const cat = (id: string | null | undefined) => (id ? lookups.categories.get(id) ?? null : null);
  return records.map((r) => {
    const meta = lookups.assets.get(r.asset_id);
    return {
      ...r,
      _assetName: meta?.name ?? 'Unknown asset',
      _assetCode: meta?.code ?? '',
      _categoryId: meta?.categoryId ?? null,
      _categoryName: cat(meta?.categoryId),
      _subTypeId: meta?.subTypeId ?? null,
      _subTypeName: cat(meta?.subTypeId),
      _expectedLocation: loc(r.expected_location_id),
      _expectedStatus: st(r.expected_status_id),
      _expectedEmployee: emp(r.expected_employee_id),
      _actualLocation: loc(r.actual_location_id),
      _actualStatus: st(r.actual_status_id),
      _actualEmployee: emp(r.actual_employee_id),
      _serialNumber: meta?.serial ?? null,
      _barcode: meta?.barcode ?? null,
      _referenceNumber: meta?.reference ?? null,
    };
  });
}
