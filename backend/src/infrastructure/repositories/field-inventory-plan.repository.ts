/**
 * Field inventory plan repository — SQL only, tenant-scoped.
 * The plan is a saved selection; it never touches the assets table.
 */
import { Inject, Injectable } from '@nestjs/common';
import {
  ApproveFieldInventoryPlanInput,
  CreateFieldInventoryPlanInput,
  EMPTY_FIELD_INVENTORY_PRESENTATION,
  FieldInventoryLocationCount,
  FieldInventoryPlan,
  FieldInventoryPlanLocation,
  FieldInventoryPlanLocationConflict,
  FieldInventoryPlanPresentation,
  UpdateFieldInventoryPlanInput,
} from '../../core/entities/field-inventory-plan.entity';
import { DatabasePort } from '../../core/ports/database.port';
import { FieldInventoryPlanPort } from '../../core/ports/field-inventory-plan.port';
import { DATABASE_PORT } from '../../core/ports/tokens';

interface PlanRow {
  id: string;
  tenant_id: string;
  title: string;
  planned_date: string | Date;
  include_sub_locations: boolean;
  hidden_columns: string[] | null;
  presentation: FieldInventoryPlanPresentation | null;
  status: FieldInventoryPlan['status'];
  notes: string | null;
  cycle_id: string | null;
  approved_at: Date | null;
  approved_by: string | null;
  approved_assets: number | null;
  created_by: string | null;
  created_at: Date;
  updated_at: Date;
}

interface LocationRow {
  plan_id: string;
  location_id: string;
  path_snapshot: string | null;
  sort_order: number | null;
  name: string;
  full_path: string;
  current_path: string;
  is_active: boolean;
}

@Injectable()
export class FieldInventoryPlanRepository implements FieldInventoryPlanPort {
  constructor(@Inject(DATABASE_PORT) private readonly db: DatabasePort) {}

  async list(tenantId: string): Promise<FieldInventoryPlan[]> {
    const { rows } = await this.db.query<PlanRow>(
      `SELECT * FROM field_inventory_plans
       WHERE tenant_id = $1
       ORDER BY planned_date DESC, created_at DESC`,
      [tenantId],
    );
    if (rows.length === 0) return [];
    const locations = await this.locationsFor(tenantId, rows.map((row) => row.id));
    return rows.map((row) => this.normalize(row, locations.get(row.id) ?? []));
  }

  async findById(id: string, tenantId: string): Promise<FieldInventoryPlan | null> {
    const { rows } = await this.db.query<PlanRow>(
      `SELECT * FROM field_inventory_plans WHERE id = $1 AND tenant_id = $2 LIMIT 1`,
      [id, tenantId],
    );
    if (!rows[0]) return null;
    const locations = await this.locationsFor(tenantId, [id]);
    return this.normalize(rows[0], locations.get(id) ?? []);
  }

  async listByCycle(tenantId: string, cycleId: string): Promise<FieldInventoryPlan[]> {
    const { rows } = await this.db.query<PlanRow>(
      `SELECT * FROM field_inventory_plans
        WHERE tenant_id = $1 AND cycle_id = $2
        ORDER BY approved_at ASC NULLS LAST, planned_date ASC, created_at ASC`,
      [tenantId, cycleId],
    );
    if (rows.length === 0) return [];
    const locations = await this.locationsFor(tenantId, rows.map((row) => row.id));
    return rows.map((row) => this.normalize(row, locations.get(row.id) ?? []));
  }

  async create(input: CreateFieldInventoryPlanInput): Promise<FieldInventoryPlan> {
    const { rows } = await this.db.query<PlanRow>(
      `INSERT INTO field_inventory_plans
         (tenant_id, title, planned_date, include_sub_locations, hidden_columns,
          presentation, status, notes, created_by)
       VALUES ($1, $2, $3::date, $4, $5::text[], $6::jsonb, 'ready', $7, $8)
       RETURNING *`,
      [
        input.tenant_id,
        input.title,
        input.planned_date,
        input.include_sub_locations ?? false,
        input.hidden_columns ?? [],
        JSON.stringify(input.presentation ?? EMPTY_FIELD_INVENTORY_PRESENTATION),
        input.notes ?? null,
        input.created_by ?? null,
      ],
    );
    const plan = rows[0];
    await this.replaceLocations(input.tenant_id, plan.id, input.locations);
    const locations = await this.locationsFor(input.tenant_id, [plan.id]);
    return this.normalize(plan, locations.get(plan.id) ?? []);
  }

  async update(id: string, tenantId: string, patch: UpdateFieldInventoryPlanInput): Promise<FieldInventoryPlan | null> {
    const { rows } = await this.db.query<PlanRow>(
      `UPDATE field_inventory_plans SET
         title = COALESCE($3, title),
         planned_date = COALESCE($4::date, planned_date),
         include_sub_locations = COALESCE($5, include_sub_locations),
         hidden_columns = COALESCE($6::text[], hidden_columns),
         presentation = COALESCE($7::jsonb, presentation),
         status = COALESCE($8, status),
         notes = CASE WHEN $9::boolean THEN $10 ELSE notes END,
         updated_at = now()
       WHERE id = $1 AND tenant_id = $2
       RETURNING *`,
      [
        id,
        tenantId,
        patch.title ?? null,
        patch.planned_date ?? null,
        patch.include_sub_locations ?? null,
        patch.hidden_columns ?? null,
        patch.presentation ? JSON.stringify(patch.presentation) : null,
        patch.status ?? null,
        patch.notes !== undefined,
        patch.notes ?? null,
      ],
    );
    if (!rows[0]) return null;
    if (patch.locations) await this.replaceLocations(tenantId, id, patch.locations);
    const locations = await this.locationsFor(tenantId, [id]);
    return this.normalize(rows[0], locations.get(id) ?? []);
  }

  async remove(id: string, tenantId: string): Promise<boolean> {
    const { rows } = await this.db.query<{ id: string }>(
      `DELETE FROM field_inventory_plans WHERE id = $1 AND tenant_id = $2 RETURNING id`,
      [id, tenantId],
    );
    return rows.length > 0;
  }

  /**
   * Approve in one statement. Only a non-approved plan is updated, so a retried
   * or concurrent request cannot add the same plan twice.
   */
  async approve(id: string, tenantId: string, input: ApproveFieldInventoryPlanInput): Promise<FieldInventoryPlan | null> {
    const { rows } = await this.db.query<PlanRow>(
      `UPDATE field_inventory_plans SET
         cycle_id = $3,
         status = 'approved',
         approved_at = now(),
         approved_by = $4,
         approved_assets = $5,
         updated_at = now()
       WHERE id = $1 AND tenant_id = $2 AND status <> 'approved'
       RETURNING *`,
      [id, tenantId, input.cycle_id, input.approved_by, input.approved_assets],
    );
    if (!rows[0]) return null;
    const locations = await this.locationsFor(tenantId, [id]);
    return this.normalize(rows[0], locations.get(id) ?? []);
  }

  /**
   * Exact-location overlap with every other saved plan. Duplicate checking is
   * advisory only: saving is never blocked by an overlap.
   */
  async findLocationConflicts(
    tenantId: string,
    locationIds: string[],
    excludePlanId?: string | null,
  ): Promise<FieldInventoryPlanLocationConflict[]> {
    if (locationIds.length === 0) return [];
    const { rows } = await this.db.query<{
      location_id: string;
      full_path: string;
      plan_id: string;
      plan_title: string;
      planned_date: string | Date;
      status: FieldInventoryPlan['status'];
    }>(
      `SELECT pl.location_id, l.full_path, p.id AS plan_id, p.title AS plan_title,
              p.planned_date, p.status
         FROM field_inventory_plan_locations pl
         JOIN field_inventory_plans p
           ON p.id = pl.plan_id AND p.tenant_id = pl.tenant_id
         JOIN locations l
           ON l.id = pl.location_id AND l.tenant_id = pl.tenant_id
        WHERE pl.tenant_id = $1
          AND pl.location_id = ANY($2::uuid[])
          AND ($3::uuid IS NULL OR p.id <> $3::uuid)
        ORDER BY p.planned_date DESC, p.created_at DESC, l.full_path`,
      [tenantId, locationIds, excludePlanId ?? null],
    );
    return rows.map((row) => ({
      location_id: row.location_id,
      full_path: row.full_path,
      plan_id: row.plan_id,
      plan_title: row.plan_title,
      planned_date: this.dateOnly(row.planned_date),
      status: row.status,
    }));
  }

  async countAssets(tenantId: string, locationIds: string[], includeSubLocations: boolean): Promise<FieldInventoryLocationCount[]> {
    if (locationIds.length === 0) return [];
    const { rows: directRows } = await this.db.query<{ location_id: string; c: string }>(
      `SELECT location_id, count(*) AS c
         FROM assets
        WHERE tenant_id = $1 AND is_active = true AND location_id = ANY($2::uuid[])
        GROUP BY location_id`,
      [tenantId, locationIds],
    );
    const direct = new Map(directRows.map((row) => [row.location_id, Number(row.c)]));

    if (!includeSubLocations) {
      return locationIds.map((locationId) => ({
        location_id: locationId,
        direct_count: direct.get(locationId) ?? 0,
        total_count: direct.get(locationId) ?? 0,
      }));
    }

    // Sum the assets of each selected location and every descendant. The path is
    // a text column, so descendants use the same prefix rule as the asset filter.
    const { rows: totalRows } = await this.db.query<{ location_id: string; c: string }>(
      `SELECT selected.id AS location_id, count(a.id) AS c
         FROM unnest($2::uuid[]) AS selected(id)
         JOIN locations root
           ON root.id = selected.id AND root.tenant_id = $1
         LEFT JOIN locations descendant
           ON descendant.tenant_id = $1
          AND (descendant.path = root.path OR descendant.path LIKE root.path || '.%')
         LEFT JOIN assets a
           ON a.tenant_id = $1 AND a.is_active = true AND a.location_id = descendant.id
        GROUP BY selected.id`,
      [tenantId, locationIds],
    );
    const total = new Map(totalRows.map((row) => [row.location_id, Number(row.c)]));
    return locationIds.map((locationId) => ({
      location_id: locationId,
      direct_count: direct.get(locationId) ?? 0,
      total_count: total.get(locationId) ?? 0,
    }));
  }

  private async replaceLocations(
    tenantId: string,
    planId: string,
    locations: CreateFieldInventoryPlanInput['locations'],
  ): Promise<void> {
    await this.db.query(
      `DELETE FROM field_inventory_plan_locations WHERE plan_id = $1 AND tenant_id = $2`,
      [planId, tenantId],
    );
    const ids = locations.map((location) => location.location_id);
    const snapshots = locations.map((location) => location.path_snapshot ?? null);
    const orders = locations.map((location, index) => location.sort_order ?? index);
    await this.db.query(
      `INSERT INTO field_inventory_plan_locations (tenant_id, plan_id, location_id, path_snapshot, sort_order)
       SELECT $1, $2, selected.location_id, selected.path_snapshot, selected.sort_order
         FROM unnest($3::uuid[], $4::text[], $5::int[]) AS selected(location_id, path_snapshot, sort_order)`,
      [tenantId, planId, ids, snapshots, orders],
    );
  }

  /** Locations of several plans in one query, keyed by plan id. */
  private async locationsFor(tenantId: string, planIds: string[]): Promise<Map<string, FieldInventoryPlanLocation[]>> {
    const { rows } = await this.db.query<LocationRow>(
      `SELECT pl.plan_id, pl.location_id, pl.path_snapshot, pl.sort_order,
              l.name, l.full_path, l.path AS current_path, l.is_active
         FROM field_inventory_plan_locations pl
         JOIN locations l
           ON l.id = pl.location_id AND l.tenant_id = pl.tenant_id
        WHERE pl.tenant_id = $1 AND pl.plan_id = ANY($2::uuid[])
        ORDER BY pl.plan_id, pl.sort_order ASC, l.full_path`,
      [tenantId, planIds],
    );
    const out = new Map<string, FieldInventoryPlanLocation[]>();
    for (const row of rows) {
      const list = out.get(row.plan_id) ?? [];
      list.push({
        location_id: row.location_id,
        path_snapshot: row.path_snapshot,
        sort_order: row.sort_order ?? list.length,
        name: row.name,
        full_path: row.full_path,
        current_path: row.current_path,
        is_active: row.is_active,
        moved: row.path_snapshot !== null && row.path_snapshot !== row.current_path,
      });
      out.set(row.plan_id, list);
    }
    return out;
  }

  private normalize(row: PlanRow, locations: FieldInventoryPlanLocation[]): FieldInventoryPlan {
    return {
      id: row.id,
      tenant_id: row.tenant_id,
      title: row.title,
      planned_date: this.dateOnly(row.planned_date),
      include_sub_locations: row.include_sub_locations,
      hidden_columns: Array.isArray(row.hidden_columns) ? row.hidden_columns : [],
      presentation: this.presentation(row.presentation),
      status: row.status,
      notes: row.notes,
      cycle_id: row.cycle_id ?? null,
      approved_at: row.approved_at ?? null,
      approved_by: row.approved_by ?? null,
      approved_assets: Number(row.approved_assets ?? 0),
      created_by: row.created_by,
      created_at: row.created_at,
      updated_at: row.updated_at,
      locations,
    };
  }

  /** Older rows read as an empty object; merge the defaults so callers never see undefined. */
  private presentation(value: FieldInventoryPlanPresentation | null): FieldInventoryPlanPresentation {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return { ...EMPTY_FIELD_INVENTORY_PRESENTATION, columns: [] };
    }
    return {
      ...EMPTY_FIELD_INVENTORY_PRESENTATION,
      ...value,
      columns: Array.isArray(value.columns) ? value.columns : [],
    };
  }

  private dateOnly(value: string | Date): string {
    if (value instanceof Date) return value.toISOString().slice(0, 10);
    return String(value).slice(0, 10);
  }
}
