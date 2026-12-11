/**
 * FieldInventoryPlanService — use cases for "field inventory by location".
 * A plan is a saved day + locations selection used to print the existing
 * inventory form, grouped by location. It never snapshots or mutates assets.
 * Reference: docs/Field-Inventory-Plan-Decisions-and-Corrections.md
 */
import { Inject, Injectable } from '@nestjs/common';
import { AuditService } from './audit.service';
import { DatabasePort } from '../core/ports/database.port';
import { FieldInventoryPlanPort } from '../core/ports/field-inventory-plan.port';
import { CyclePort, RecordPort } from '../core/ports/inventory.port';
import {
  FieldInventoryOrientation,
  FieldInventoryPlan,
  FieldInventoryPlanCounts,
  FieldInventoryPlanLocationConflict,
  FieldInventoryPlanPresentation,
  FieldInventoryLocationRef,
  FieldInventoryRowHeight,
} from '../core/entities/field-inventory-plan.entity';
import { AUDIT_EVENTS } from '../core/constants/audit-events';
import { REPORT_CATALOG } from '../core/constants/report-catalog';
import { CYCLE_PORT, DATABASE_PORT, FIELD_INVENTORY_PLAN_PORT, RECORD_PORT } from '../core/ports/tokens';

export const MAX_PLAN_LOCATIONS = 100;
export const MIN_FONT_SIZE = 7;
export const MAX_FONT_SIZE = 16;
export const MIN_ROW_HEIGHT_POINTS = 16;
export const MAX_ROW_HEIGHT_POINTS = 64;
export const MIN_COLUMN_WIDTH = 3;
export const MAX_COLUMN_WIDTH = 60;
export const MAX_BLANK_ROWS_PER_LOCATION = 50;
/** 0 = the plan never chose a value, so the tenant/report-designer default applies. */
export const EMPTY_FONT_SIZE = 0;
export const EMPTY_ROW_HEIGHT_POINTS = 0;

/** Upper bound for one printed plan; a larger plan is refused, never cut silently. */
export function maxPlanAssets(): number {
  const raw = Number(process.env.FIELD_INVENTORY_MAX_ASSETS ?? 2000);
  return Number.isInteger(raw) && raw > 0 ? raw : 2000;
}

interface LocationLookup {
  id: string;
  path: string;
}

export interface FieldInventoryPlanWarning {
  code: 'LOCATION_INACTIVE' | 'LOCATION_MOVED' | 'LOCATION_EMPTY' | 'PLAN_EMPTY';
  location_id?: string;
}

export interface FieldInventoryPlanSummary {
  plan: FieldInventoryPlan;
  counts: FieldInventoryPlanCounts;
  max_assets: number;
  exceeds_limit: boolean;
  warnings: FieldInventoryPlanWarning[];
}

/** Result of approving a plan into the annual inventory cycle. */
export interface FieldInventoryPlanApproval {
  plan: FieldInventoryPlan;
  cycle: {
    id: string;
    year: number;
    status: string;
  };
  /** Snapshot rows added by this approval (assets already in the cycle are skipped). */
  added_assets: number;
  /** True when the plan had already been approved (the call is idempotent). */
  already_approved: boolean;
}

@Injectable()
export class FieldInventoryPlanService {
  constructor(
    @Inject(FIELD_INVENTORY_PLAN_PORT) private readonly plans: FieldInventoryPlanPort,
    @Inject(CYCLE_PORT) private readonly cycles: CyclePort,
    @Inject(RECORD_PORT) private readonly records: RecordPort,
    @Inject(DATABASE_PORT) private readonly db: DatabasePort,
    private readonly audit: AuditService,
  ) {}

  async list(tenantId: string): Promise<FieldInventoryPlan[]> {
    await this.db.setTenant(tenantId);
    return this.plans.list(tenantId);
  }

  /** Plans merged into one annual cycle, in approval order. */
  async listByCycle(tenantId: string, cycleId: string): Promise<FieldInventoryPlan[]> {
    await this.db.setTenant(tenantId);
    return this.plans.listByCycle(tenantId, cycleId);
  }

  /**
   * Location picker options for the plan screen. Guarded by inventory.view so a
   * field team does not need the location-administration permission to plan.
   */
  async locationOptions(tenantId: string): Promise<Array<{
    id: string;
    name: string;
    full_path: string;
    level_number: number;
    is_active: boolean;
  }>> {
    await this.db.setTenant(tenantId);
    const { rows } = await this.db.query<{
      id: string;
      name: string;
      full_path: string;
      level_number: number;
      is_active: boolean;
    }>(
      `SELECT id, name, full_path, level_number, is_active
         FROM locations
        WHERE tenant_id = $1
        ORDER BY full_path`,
      [tenantId],
    );
    return rows;
  }

  async getById(tenantId: string, id: string): Promise<FieldInventoryPlan> {
    await this.db.setTenant(tenantId);
    const plan = await this.plans.findById(id, tenantId);
    if (!plan) throw new Error('FIELD_INVENTORY_PLAN_NOT_FOUND');
    return plan;
  }

  async create(
    tenantId: string,
    userId: string | null,
    input: {
      title?: unknown;
      planned_date?: unknown;
      include_sub_locations?: unknown;
      hidden_columns?: unknown;
      presentation?: unknown;
      notes?: unknown;
      location_ids?: unknown;
    },
  ): Promise<FieldInventoryPlan> {
    await this.db.setTenant(tenantId);
    const title = this.title(input.title);
    const plannedDate = this.date(input.planned_date);
    const notes = this.notes(input.notes);
    const locationIds = this.locationIds(input.location_ids);
    const locations = await this.resolveLocations(tenantId, locationIds);
    const presentation = this.presentation(input.presentation);
    const plan = await this.plans.create({
      tenant_id: tenantId,
      title,
      planned_date: plannedDate,
      include_sub_locations: this.flag(input.include_sub_locations),
      hidden_columns: presentation && presentation.columns.length > 0
        ? this.hiddenFromPresentation(presentation)
        : this.hiddenColumns(input.hidden_columns),
      ...(presentation ? { presentation } : {}),
      notes,
      created_by: userId,
      locations,
    });
    await this.audit.log({
      tenant_id: tenantId,
      userId,
      action: AUDIT_EVENTS.FIELD_INVENTORY_PLAN_CREATED,
      entity: 'field_inventory_plan',
      entityId: plan.id,
      metadata: { title, planned_date: plannedDate, locations: locations.length },
    }).catch(() => undefined);
    return plan;
  }

  async update(
    tenantId: string,
    userId: string | null,
    id: string,
    input: {
      title?: unknown;
      planned_date?: unknown;
      include_sub_locations?: unknown;
      hidden_columns?: unknown;
      presentation?: unknown;
      notes?: unknown;
      location_ids?: unknown;
    },
  ): Promise<FieldInventoryPlan> {
    await this.db.setTenant(tenantId);
    const existing = await this.plans.findById(id, tenantId);
    if (!existing) throw new Error('FIELD_INVENTORY_PLAN_NOT_FOUND');
    // Once approved, the plan is the evidence of what was snapshotted into the
    // cycle. Its date, scope and locations are frozen; layout and notes are not.
    if (existing.status === 'approved' && (
      input.location_ids !== undefined
      || input.include_sub_locations !== undefined
      || input.planned_date !== undefined
    )) {
      throw new Error('FIELD_INVENTORY_PLAN_APPROVED_IMMUTABLE');
    }

    let locations: FieldInventoryLocationRef[] | undefined;
    if (input.location_ids !== undefined) {
      const locationIds = this.locationIds(input.location_ids);
      locations = await this.resolveLocations(tenantId, locationIds);
    }
    const presentation = this.presentation(input.presentation);
    // A saved presentation owns the visible-column set; hidden_columns stays in
    // sync so older readers (and the legacy export rule) see the same form.
    const hidden = presentation && presentation.columns.length > 0
      ? this.hiddenFromPresentation(presentation)
      : input.hidden_columns !== undefined ? this.hiddenColumns(input.hidden_columns) : undefined;
    const plan = await this.plans.update(id, tenantId, {
      ...(input.title !== undefined ? { title: this.title(input.title) } : {}),
      ...(input.planned_date !== undefined ? { planned_date: this.date(input.planned_date) } : {}),
      ...(input.include_sub_locations !== undefined ? { include_sub_locations: this.flag(input.include_sub_locations) } : {}),
      ...(hidden !== undefined ? { hidden_columns: hidden } : {}),
      ...(presentation ? { presentation } : {}),
      ...(input.notes !== undefined ? { notes: this.notes(input.notes) } : {}),
      ...(locations ? { locations } : {}),
    });
    if (!plan) throw new Error('FIELD_INVENTORY_PLAN_NOT_FOUND');
    await this.audit.log({
      tenant_id: tenantId,
      userId,
      action: AUDIT_EVENTS.FIELD_INVENTORY_PLAN_UPDATED,
      entity: 'field_inventory_plan',
      entityId: id,
      metadata: { fields: Object.keys(input).filter((key) => input[key as keyof typeof input] !== undefined) },
    }).catch(() => undefined);
    return plan;
  }

  async remove(tenantId: string, userId: string | null, id: string): Promise<{ deleted: true }> {
    await this.db.setTenant(tenantId);
    const existing = await this.plans.findById(id, tenantId);
    if (!existing) throw new Error('FIELD_INVENTORY_PLAN_NOT_FOUND');
    if (!(await this.plans.remove(id, tenantId))) throw new Error('FIELD_INVENTORY_PLAN_NOT_FOUND');
    await this.audit.log({
      tenant_id: tenantId,
      userId,
      action: AUDIT_EVENTS.FIELD_INVENTORY_PLAN_DELETED,
      entity: 'field_inventory_plan',
      entityId: id,
      metadata: { title: existing.title, planned_date: existing.planned_date },
    }).catch(() => undefined);
    return { deleted: true };
  }

  /**
   * Approve a plan into the annual inventory cycle.
   *
   * The schema already allows one cycle per tenant/year, so approving several
   * plans for 2026 merges them into the same cycle. Each plan's assets are
   * snapshotted with ON CONFLICT DO NOTHING, which keeps overlapping locations
   * from creating duplicate records. Approval is idempotent and audited.
   */
  async approve(tenantId: string, userId: string | null, id: string): Promise<FieldInventoryPlanApproval> {
    await this.db.setTenant(tenantId);
    const plan = await this.plans.findById(id, tenantId);
    if (!plan) throw new Error('FIELD_INVENTORY_PLAN_NOT_FOUND');

    const locations = plan.locations ?? [];
    if (locations.length === 0) throw new Error('FIELD_INVENTORY_LOCATIONS_REQUIRED');
    const year = Number(plan.planned_date.slice(0, 4));
    if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new Error('FIELD_INVENTORY_DATE_INVALID');

    if (plan.status === 'approved') {
      const cycle = plan.cycle_id
        ? await this.cycles.findById(plan.cycle_id, tenantId)
        : await this.cycles.findByYear(tenantId, year);
      if (!cycle) throw new Error('CYCLE_NOT_FOUND');
      return {
        plan,
        cycle: { id: cycle.id, year: cycle.year, status: cycle.status },
        added_assets: 0,
        already_approved: true,
      };
    }

    // One existing cycle per year is reused; otherwise the first approval for
    // that year creates it. A multi-location plan is not a single cycle scope,
    // so the cycle is marked "planned" (scope_all = false) rather than all assets.
    let cycle = await this.cycles.findByYear(tenantId, year);
    if (!cycle) {
      const scope = locations.length === 1
        ? { location_id: locations[0].location_id, include_descendants: plan.include_sub_locations }
        : { all: false };
      cycle = await this.cycles.create(tenantId, year, scope);
    }
    if (cycle.status === 'closed') throw new Error('CYCLE_CLOSED_CANNOT_APPROVE');

    let added = 0;
    for (const location of locations) {
      added += await this.records.createSnapshot(tenantId, cycle.id, {
        location_id: location.location_id,
        include_descendants: plan.include_sub_locations,
      });
    }

    const approved = await this.plans.approve(id, tenantId, {
      cycle_id: cycle.id,
      approved_by: userId,
      approved_assets: added,
    });
    if (!approved) {
      // A concurrent request approved it first; report its state, not a duplicate.
      const current = await this.plans.findById(id, tenantId);
      if (!current) throw new Error('FIELD_INVENTORY_PLAN_NOT_FOUND');
      return {
        plan: current,
        cycle: { id: cycle.id, year: cycle.year, status: cycle.status },
        added_assets: 0,
        already_approved: true,
      };
    }

    await this.audit.log({
      tenant_id: tenantId,
      userId,
      action: AUDIT_EVENTS.FIELD_INVENTORY_PLAN_APPROVED,
      entity: 'field_inventory_plan',
      entityId: id,
      metadata: {
        title: plan.title,
        year,
        cycle_id: cycle.id,
        locations: locations.length,
        added_assets: added,
      },
    }).catch(() => undefined);

    return {
      plan: approved,
      cycle: { id: cycle.id, year: cycle.year, status: cycle.status },
      added_assets: added,
      already_approved: false,
    };
  }

  /** Live counters for locations picked on screen, before the plan is saved. */
  async counts(
    tenantId: string,
    locationIdsInput: unknown,
    includeSubLocations: unknown,
  ): Promise<FieldInventoryPlanCounts> {
    await this.db.setTenant(tenantId);
    const locationIds = this.locationIds(locationIdsInput);
    await this.resolveLocations(tenantId, locationIds);
    const includeSub = this.flag(includeSubLocations);
    const locations = await this.plans.countAssets(tenantId, locationIds, includeSub);
    return {
      include_sub_locations: includeSub,
      total_assets: locations.reduce((sum, row) => sum + row.total_count, 0),
      locations,
    };
  }

  /** Counters plus the warnings the plan screen shows before printing. */
  async summary(tenantId: string, id: string): Promise<FieldInventoryPlanSummary> {
    const plan = await this.getById(tenantId, id);
    const locationIds = (plan.locations ?? []).map((location) => location.location_id);
    const locations = await this.plans.countAssets(tenantId, locationIds, plan.include_sub_locations);
    const counts: FieldInventoryPlanCounts = {
      include_sub_locations: plan.include_sub_locations,
      total_assets: locations.reduce((sum, row) => sum + row.total_count, 0),
      locations,
    };
    const byId = new Map(locations.map((row) => [row.location_id, row]));
    const warnings: FieldInventoryPlanWarning[] = [];
    for (const location of plan.locations ?? []) {
      if (!location.is_active) warnings.push({ code: 'LOCATION_INACTIVE', location_id: location.location_id });
      if (location.moved) warnings.push({ code: 'LOCATION_MOVED', location_id: location.location_id });
      if ((byId.get(location.location_id)?.total_count ?? 0) === 0) {
        warnings.push({ code: 'LOCATION_EMPTY', location_id: location.location_id });
      }
    }
    if (counts.total_assets === 0) warnings.push({ code: 'PLAN_EMPTY' });
    const max = maxPlanAssets();
    return { plan, counts, max_assets: max, exceeds_limit: counts.total_assets > max, warnings };
  }

  /** The plan's export context; refuses a plan above the configured row cap. */
  async forExport(tenantId: string, id: string): Promise<FieldInventoryPlanSummary> {
    const summary = await this.summary(tenantId, id);
    if (summary.exceeds_limit) throw new Error('FIELD_INVENTORY_TOO_MANY_ASSETS');
    return summary;
  }

  /**
   * Other plans that already select any of these exact locations. The current
   * plan is excluded when editing. An overlap is a warning, never a refusal.
   */
  async locationConflicts(
    tenantId: string,
    locationIdsInput: unknown,
    excludePlanIdInput: unknown,
  ): Promise<FieldInventoryPlanLocationConflict[]> {
    await this.db.setTenant(tenantId);
    if (!Array.isArray(locationIdsInput) || locationIdsInput.length === 0) return [];
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const locationIds = [...new Set(locationIdsInput.map((item) => String(item ?? '')).filter((id) => uuid.test(id)))];
    if (locationIds.length === 0) return [];
    const exclude = typeof excludePlanIdInput === 'string' && uuid.test(excludePlanIdInput)
      ? excludePlanIdInput
      : null;
    return this.plans.findLocationConflicts(tenantId, locationIds, exclude);
  }

  async recordExported(tenantId: string, userId: string | null, id: string, format: string): Promise<void> {
    const plan = await this.getById(tenantId, id);
    await this.audit.log({
      tenant_id: tenantId,
      userId,
      action: AUDIT_EVENTS.FIELD_INVENTORY_PLAN_EXPORTED,
      entity: 'field_inventory_plan',
      entityId: id,
      metadata: { format, title: plan.title, planned_date: plan.planned_date },
    }).catch(() => undefined);
  }

  private async resolveLocations(tenantId: string, locationIds: string[]): Promise<FieldInventoryLocationRef[]> {
    const { rows } = await this.db.query<LocationLookup>(
      `SELECT id, path FROM locations WHERE tenant_id = $1 AND id = ANY($2::uuid[])`,
      [tenantId, locationIds],
    );
    const byId = new Map(rows.map((row) => [row.id, row]));
    const missing = locationIds.filter((id) => !byId.has(id));
    if (missing.length > 0) throw new Error('FIELD_INVENTORY_LOCATION_NOT_FOUND');
    return locationIds.map((locationId) => ({
      location_id: locationId,
      path_snapshot: byId.get(locationId)?.path ?? null,
    }));
  }

  private title(value: unknown): string {
    const title = typeof value === 'string' ? value.trim() : '';
    if (title.length < 2 || title.length > 120) throw new Error('FIELD_INVENTORY_TITLE_INVALID');
    return title;
  }

  private date(value: unknown): string {
    const text = typeof value === 'string' ? value.trim() : '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) throw new Error('FIELD_INVENTORY_DATE_INVALID');
    const parsed = new Date(`${text}T00:00:00.000Z`);
    if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== text) {
      throw new Error('FIELD_INVENTORY_DATE_INVALID');
    }
    return text;
  }

  private notes(value: unknown): string | null {
    if (value === undefined || value === null) return null;
    if (typeof value !== 'string') throw new Error('FIELD_INVENTORY_NOTES_INVALID');
    const notes = value.trim();
    if (notes.length > 500) throw new Error('FIELD_INVENTORY_NOTES_INVALID');
    return notes || null;
  }

  private locationIds(value: unknown): string[] {
    if (!Array.isArray(value) || value.length === 0) throw new Error('FIELD_INVENTORY_LOCATIONS_REQUIRED');
    if (value.length > MAX_PLAN_LOCATIONS) throw new Error('FIELD_INVENTORY_TOO_MANY_LOCATIONS');
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const raw = value.map((item) => String(item ?? ''));
    if (raw.some((item) => !uuid.test(item))) throw new Error('FIELD_INVENTORY_LOCATION_NOT_FOUND');
    return [...new Set(raw)];
  }

  private flag(value: unknown): boolean {
    return value === true || value === 'true' || value === '1' || value === 1;
  }

  private hiddenColumns(value: unknown): string[] {
    if (value === undefined || value === null) return [];
    if (!Array.isArray(value)) return [];
    const allowed = new Set(REPORT_CATALOG['inventory-form']?.columns ?? []);
    return [...new Set(value.map((item) => String(item ?? '')).filter((item) => allowed.has(item)))];
  }

  /**
   * Phase 3 layout. Unknown column keys are ignored, an all-hidden layout is
   * refused (it would print a blank page), and an unknown orientation/row
   * height is refused instead of silently falling back.
   */
  private presentation(value: unknown): FieldInventoryPlanPresentation | undefined {
    if (value === undefined) return undefined;
    if (value === null) return undefined;
    if (typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('FIELD_INVENTORY_PRESENTATION_INVALID');
    }
    const raw = value as Record<string, unknown>;
    const allowed = new Set(REPORT_CATALOG['inventory-form']?.columns ?? []);

    let columns: FieldInventoryPlanPresentation['columns'] = [];
    if (raw.columns !== undefined) {
      if (!Array.isArray(raw.columns)) throw new Error('FIELD_INVENTORY_PRESENTATION_INVALID');
      const seen = new Set<string>();
      for (const item of raw.columns) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
        const column = item as Record<string, unknown>;
        const key = typeof column.key === 'string' ? column.key : '';
        if (!allowed.has(key) || seen.has(key)) continue;
        seen.add(key);
        columns.push({ key, visible: column.visible !== false });
      }
      if (columns.length > 0 && columns.every((column) => !column.visible)) {
        throw new Error('FIELD_INVENTORY_PRESENTATION_INVALID');
      }
    }

    const rowHeight = raw.row_height ?? 'normal';
    if (rowHeight !== 'compact' && rowHeight !== 'normal' && rowHeight !== 'tall') {
      throw new Error('FIELD_INVENTORY_PRESENTATION_INVALID');
    }
    const orientation = raw.orientation ?? 'auto';
    if (orientation !== 'auto' && orientation !== 'portrait' && orientation !== 'landscape') {
      throw new Error('FIELD_INVENTORY_PRESENTATION_INVALID');
    }
    const rowsPerPage = raw.rows_per_page ?? 0;
    if (!Number.isInteger(rowsPerPage) || (rowsPerPage as number) < 0 || (rowsPerPage as number) > 50) {
      throw new Error('FIELD_INVENTORY_PRESENTATION_INVALID');
    }
    const showTotals = raw.show_totals ?? false;
    if (typeof showTotals !== 'boolean') throw new Error('FIELD_INVENTORY_PRESENTATION_INVALID');

    // Optional Phase 4 formatting. Legacy plans keep 0 so the designer default applies.
    const fontSize = raw.font_size === undefined ? EMPTY_FONT_SIZE : raw.font_size;
    if (!Number.isInteger(fontSize)
      || ((fontSize as number) !== 0 && ((fontSize as number) < MIN_FONT_SIZE || (fontSize as number) > MAX_FONT_SIZE))) {
      throw new Error('FIELD_INVENTORY_PRESENTATION_INVALID');
    }
    const rowHeightPoints = raw.row_height_points === undefined ? EMPTY_ROW_HEIGHT_POINTS : raw.row_height_points;
    if (!Number.isInteger(rowHeightPoints)
      || ((rowHeightPoints as number) !== 0
        && ((rowHeightPoints as number) < MIN_ROW_HEIGHT_POINTS || (rowHeightPoints as number) > MAX_ROW_HEIGHT_POINTS))) {
      throw new Error('FIELD_INVENTORY_PRESENTATION_INVALID');
    }
    const columnWidths: Record<string, number> = {};
    if (raw.column_widths !== undefined) {
      if (!raw.column_widths || typeof raw.column_widths !== 'object' || Array.isArray(raw.column_widths)) {
        throw new Error('FIELD_INVENTORY_PRESENTATION_INVALID');
      }
      for (const [key, value] of Object.entries(raw.column_widths as Record<string, unknown>)) {
        if (!allowed.has(key)) continue;
        if (typeof value !== 'number' || !Number.isFinite(value) || value < MIN_COLUMN_WIDTH || value > MAX_COLUMN_WIDTH) continue;
        columnWidths[key] = Math.round(value * 10) / 10;
      }
    }
    const blankRows: Record<string, number> = {};
    if (raw.blank_rows !== undefined) {
      if (!raw.blank_rows || typeof raw.blank_rows !== 'object' || Array.isArray(raw.blank_rows)) {
        throw new Error('FIELD_INVENTORY_PRESENTATION_INVALID');
      }
      for (const [key, value] of Object.entries(raw.blank_rows as Record<string, unknown>)) {
        if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > MAX_BLANK_ROWS_PER_LOCATION) continue;
        blankRows[key] = value;
      }
    }

    return {
      version: 1,
      columns,
      row_height: rowHeight as FieldInventoryRowHeight,
      orientation: orientation as FieldInventoryOrientation,
      rows_per_page: rowsPerPage as number,
      show_totals: showTotals,
      font_size: fontSize as number,
      row_height_points: rowHeightPoints as number,
      column_widths: columnWidths,
      blank_rows: blankRows,
    };
  }

  /** The legacy hidden list implied by a saved column order/visibility. */
  private hiddenFromPresentation(presentation: FieldInventoryPlanPresentation): string[] {
    const visible = new Set(presentation.columns.filter((column) => column.visible).map((column) => column.key));
    return (REPORT_CATALOG['inventory-form']?.columns ?? []).filter((key) => !visible.has(key));
  }
}
