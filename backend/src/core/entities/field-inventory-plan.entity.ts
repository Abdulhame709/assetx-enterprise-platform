/**
 * Field inventory plan — ENT-FIELD-INVENTORY-PLAN.
 * A saved selection of one planned visit day and one or more locations. It is a
 * printing/planning aid only: it never snapshots assets and never changes them.
 * See docs/Field-Inventory-Plan-Decisions-and-Corrections.md (D1–D14).
 */

export type FieldInventoryPlanStatus = 'draft' | 'ready' | 'printed';

export interface FieldInventoryPlanLocation {
  location_id: string;
  /** location path when the plan was saved (null for rows saved before this rule) */
  path_snapshot: string | null;
  /** current path, name and active flag (joined at read time) */
  name: string;
  full_path: string;
  current_path: string;
  is_active: boolean;
  /** the location was moved after the plan was saved */
  moved: boolean;
}

export interface FieldInventoryPlan {
  id: string;
  tenant_id: string;
  title: string;
  /** YYYY-MM-DD */
  planned_date: string;
  include_sub_locations: boolean;
  hidden_columns: string[];
  status: FieldInventoryPlanStatus;
  notes: string | null;
  created_by: string | null;
  created_at: Date;
  updated_at: Date;
  /** selected locations, included by the repository on read */
  locations?: FieldInventoryPlanLocation[];
}

export interface FieldInventoryLocationRef {
  location_id: string;
  path_snapshot?: string | null;
}

export interface CreateFieldInventoryPlanInput {
  tenant_id: string;
  title: string;
  planned_date: string;
  include_sub_locations?: boolean;
  hidden_columns?: string[];
  notes?: string | null;
  created_by?: string | null;
  locations: FieldInventoryLocationRef[];
}

export interface UpdateFieldInventoryPlanInput {
  title?: string;
  planned_date?: string;
  include_sub_locations?: boolean;
  hidden_columns?: string[];
  notes?: string | null;
  status?: FieldInventoryPlanStatus;
  locations?: FieldInventoryLocationRef[];
}

/** Per-location counter used by the plan screen before and after saving. */
export interface FieldInventoryLocationCount {
  location_id: string;
  /** assets whose location is exactly this location */
  direct_count: number;
  /** assets in this location plus all of its descendants */
  total_count: number;
}

export interface FieldInventoryPlanCounts {
  include_sub_locations: boolean;
  total_assets: number;
  locations: FieldInventoryLocationCount[];
}
