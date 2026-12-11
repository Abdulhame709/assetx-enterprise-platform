/**
 * Field inventory plan — ENT-FIELD-INVENTORY-PLAN.
 * A saved selection of one planned visit day and one or more locations. It is a
 * printing/planning aid only: it never snapshots assets and never changes them.
 * See docs/Field-Inventory-Plan-Decisions-and-Corrections.md (D1–D14).
 */

export type FieldInventoryPlanStatus = 'draft' | 'ready' | 'printed' | 'approved';

export type FieldInventoryRowHeight = 'compact' | 'normal' | 'tall';
export type FieldInventoryOrientation = 'auto' | 'portrait' | 'landscape';

export interface FieldInventoryPresentationColumn {
  key: string;
  visible: boolean;
}

/**
 * Phase 3 layout saved with a plan. `columns` is the full catalog in print
 * order; an empty list means "derive from hidden_columns" (legacy plans).
 */
export interface FieldInventoryPlanPresentation {
  version: 1;
  columns: FieldInventoryPresentationColumn[];
  row_height: FieldInventoryRowHeight;
  orientation: FieldInventoryOrientation;
  /** 0 = let the PDF engine fit as many rows as the page allows */
  rows_per_page: number;
  show_totals: boolean;
  /** table font size in points (7–16); 0 keeps the report designer default */
  font_size: number;
  /** exact printed row height in points (16–64); 0 derives it from `row_height` */
  row_height_points: number;
  /** per-column share of the table width (percent), keyed by catalog column */
  column_widths: Record<string, number>;
  /** extra blank numbered lines after a selected location, keyed by location id */
  blank_rows: Record<string, number>;
}

export const EMPTY_FIELD_INVENTORY_PRESENTATION: FieldInventoryPlanPresentation = {
  version: 1,
  columns: [],
  row_height: 'normal',
  orientation: 'auto',
  rows_per_page: 0,
  // The printed inventory form never showed a totals row before Phase 3.
  show_totals: false,
  // 0 = no plan override; the tenant/report-designer default applies.
  font_size: 0,
  row_height_points: 0,
  column_widths: {},
  blank_rows: {},
};

export interface FieldInventoryPlanLocation {
  location_id: string;
  /** location path when the plan was saved (null for rows saved before this rule) */
  path_snapshot: string | null;
  /** 0-based order in which the locations were picked (the walking route) */
  sort_order: number;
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
  presentation: FieldInventoryPlanPresentation;
  status: FieldInventoryPlanStatus;
  notes: string | null;
  /** annual inventory cycle the plan was approved into (one per tenant/year). */
  cycle_id: string | null;
  approved_at: Date | null;
  approved_by: string | null;
  /** snapshot rows actually added on approval (0 for assets already in the cycle). */
  approved_assets: number;
  created_by: string | null;
  created_at: Date;
  updated_at: Date;
  /** selected locations, included by the repository on read */
  locations?: FieldInventoryPlanLocation[];
}

export interface FieldInventoryLocationRef {
  location_id: string;
  path_snapshot?: string | null;
  /** 0-based pick order; the repository assigns it from the array position. */
  sort_order?: number;
}

/** Approval payload — written in one statement so a plan cannot be half-approved. */
export interface ApproveFieldInventoryPlanInput {
  cycle_id: string;
  approved_by: string | null;
  approved_assets: number;
}

export interface CreateFieldInventoryPlanInput {
  tenant_id: string;
  title: string;
  planned_date: string;
  include_sub_locations?: boolean;
  hidden_columns?: string[];
  presentation?: FieldInventoryPlanPresentation;
  notes?: string | null;
  created_by?: string | null;
  locations: FieldInventoryLocationRef[];
}

export interface UpdateFieldInventoryPlanInput {
  title?: string;
  planned_date?: string;
  include_sub_locations?: boolean;
  hidden_columns?: string[];
  presentation?: FieldInventoryPlanPresentation;
  notes?: string | null;
  status?: FieldInventoryPlanStatus;
  locations?: FieldInventoryLocationRef[];
}

/**
 * A location that is already used by another saved plan. Plans are allowed to
 * overlap; the screen only warns so the field team can confirm.
 */
export interface FieldInventoryPlanLocationConflict {
  location_id: string;
  full_path: string;
  plan_id: string;
  plan_title: string;
  planned_date: string;
  status: FieldInventoryPlanStatus;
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
