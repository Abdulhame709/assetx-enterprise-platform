/**
 * Asset Experience types (Phase P2). Mirrors the backend asset/analytics/
 * lifecycle/movement/audit contracts consumed by the Asset UI.
 */

export interface AssetSummary {
  id: string;
  name: string;
  full_asset_code: string;
  base_asset_code: string;
  quantity: number;
  /** Present on list payloads too (the API summary projection now carries it). */
  category_id?: string | null;
  status_id: string | null;
  location_id: string | null;
  employee_id: string | null;
  purchase_price: string;
  is_active: boolean;
  /** presentation-only human-readable names (from the mapping layer) */
  _categoryName?: string;
  _locationName?: string;
  _employeeName?: string;
  _statusName?: string;
}

export interface AssetDetail extends AssetSummary {
  description: string | null;
  category_id: string | null;
  model_id: string | null;
  serial_number: string | null;
  barcode: string | null;
  purchase_date: string | null;
  depreciation_rate: string | null;
  useful_life: number | null;
  reference_number: string | null;
  notes: string | null;
  /** code used by the previous system; shown only when present */
  legacy_code?: string | null;
  created_at: string;
  updated_at: string;
}

/** Read-only, live calculation returned by GET /assets/:id/depreciation. */
export interface AssetDepreciation {
  asset_id: string;
  purchase_price: number;
  purchase_date: string;
  depreciation_rate: number;
  useful_life: number | null;
  yearsOwned: number;
  bookValue: number;
  depreciationPercentage: number;
  ageYears: number;
  ageMonths: number;
}

export interface AssetQuery {
  q?: string;
  category_id?: string;
  location_id?: string;
  status_id?: string;
  employee_id?: string;
  page?: number;
  limit?: number;
}

/** Live duplicate/similarity candidate from GET /assets/similar (P1-2). */
export interface SimilarAsset {
  id: string;
  name: string;
  full_asset_code: string | null;
  location_name: string | null;
  /** 0..1 similarity; warning is true from 0.75 and a suggestion from 0.5. */
  similarity: number;
  warning: boolean;
}

/** Asset-centric locations + quantities panel (P1-4). */
export interface AssetLocationInventoryRow {
  record_id: string;
  cycle_id: string;
  cycle_year: number;
  expected_location_id: string | null;
  expected_location: string | null;
  actual_location_id: string | null;
  actual_location: string | null;
  expected_quantity: number | null;
  actual_quantity: number | null;
  result: string;
  inventory_date: string | null;
}

export interface AssetLocationMovementRow {
  id: string;
  movement_type: string;
  status: string;
  from_location: string | null;
  to_location: string | null;
  quantity: number | null;
  created_at: string;
}

export interface AssetLocations {
  asset_id: string;
  total_quantity: number;
  current: {
    location_id: string | null;
    location_name: string | null;
    full_path: string | null;
    quantity: number;
  };
  inventory: AssetLocationInventoryRow[];
  movements: AssetLocationMovementRow[];
}

export interface PagedAssets {
  items: AssetSummary[];
  total: number;
}

export interface AnalyticsBucket {
  name: string;
  count: number;
}

export interface LifecycleDistributionBucket {
  state: string;
  count: number;
}

export interface AssetAnalyticsSummary {
  /** Optional richer read-only metric from GET /dashboard/assets. */
  total_value?: number;
  total_assets: number;
  active_assets: number;
  assigned_assets: number;
  maintenance_assets: number;
  disposed_assets: number;
  archived_assets: number;
  by_category: AnalyticsBucket[];
  by_location: AnalyticsBucket[];
  lifecycle_distribution: LifecycleDistributionBucket[];
}

export interface LifecycleState {
  assetId: string;
  state: string;
  timestamp: string;
}

export interface LifecycleTransitionRule {
  from: string;
  to: string;
  reason?: string;
}

export interface LifecycleTransitions {
  assetId: string;
  state: string;
  allowedTransitions: LifecycleTransitionRule[];
}

export type MovementType = 'transfer' | 'assignment' | 'return' | 'maintenance_return' | 'disposal' | 'retirement';
export type MovementStatus = 'pending' | 'approved' | 'rejected';

export interface AssetMovement {
  id: string;
  asset_id: string;
  movement_type: MovementType;
  from_location_id: string | null;
  to_location_id: string | null;
  from_employee_id: string | null;
  to_employee_id: string | null;
  reason: string | null;
  status: MovementStatus;
  performed_by: string | null;
  created_at: string;
}

export interface AuditEvent {
  id: string;
  action_type: string;
  entity: string;
  entity_id: string;
  metadata: Record<string, unknown> | null;
  user_id: string | null;
  created_at: string;
}
