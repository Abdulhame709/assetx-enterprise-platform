/**
 * MovementRepository — infrastructure implementation of MovementPort.
 * Reference: Data Dictionary (DOC-24) TB-MOVEMENT · ADR-007 (status lifecycle)
 */
import { Inject, Injectable } from '@nestjs/common';
import { DatabasePort } from '../../core/ports/database.port';
import { AssetMovement, MovementStatus, MovementType } from '../../core/entities/movement.entity';
import { CreateMovementInput, MovementPort } from '../../core/ports/movement.port';
import { DATABASE_PORT } from '../../core/ports/tokens';
import { maxExportRows, normalizePaging } from '../../common/utils/pagination';

@Injectable()
export class MovementRepository implements MovementPort {
  constructor(@Inject(DATABASE_PORT) private readonly db: DatabasePort) {}

  async create(input: CreateMovementInput): Promise<AssetMovement> {
    const { rows } = await this.db.query<AssetMovement>(
      `INSERT INTO asset_movements
         (tenant_id, asset_id, movement_type,
          from_location_id, to_location_id, from_employee_id, to_employee_id,
          from_status_id, to_status_id, reason, reference_number, quantity, notes,
          performed_by, inventory_cycle_id, inventory_record_id, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,'pending')
       RETURNING *`,
      [
        input.tenant_id, input.asset_id, input.movement_type,
        input.from_location_id ?? null, input.to_location_id ?? null,
        input.from_employee_id ?? null, input.to_employee_id ?? null,
        input.from_status_id ?? null, input.to_status_id ?? null,
        input.reason ?? null, input.reference_number ?? null,
        input.quantity ?? null, input.notes ?? null, input.performed_by ?? null,
        input.inventory_cycle_id ?? null, input.inventory_record_id ?? null,
      ],
    );
    return rows[0];
  }

  async findById(id: string, tenantId: string): Promise<AssetMovement | null> {
    const { rows } = await this.db.query<AssetMovement>(
      `SELECT * FROM asset_movements WHERE id = $1 AND tenant_id = $2 LIMIT 1`,
      [id, tenantId],
    );
    return rows[0] ?? null;
  }

  async listByAsset(assetId: string, tenantId: string): Promise<AssetMovement[]> {
    const { rows } = await this.db.query<AssetMovement>(
      // Newest first, bounded: one asset can accumulate unbounded history.
      `SELECT * FROM asset_movements WHERE asset_id = $1 AND tenant_id = $2 ORDER BY created_at DESC LIMIT $3`,
      [assetId, tenantId, 1000],
    );
    return rows;
  }

  async list(tenantId: string, filter?: { status?: MovementStatus; movement_type?: MovementType; limit?: number }): Promise<AssetMovement[]> {
    let where = `tenant_id = $1`;
    const params: unknown[] = [tenantId];
    if (filter?.status) { params.push(filter.status); where += ` AND status = $${params.length}`; }
    if (filter?.movement_type) { params.push(filter.movement_type); where += ` AND movement_type = $${params.length}`; }
    const { rows } = await this.db.query<AssetMovement>(
      // Bounded by the same ceiling as exports (EXPORT_MAX_ROWS) so this can never
      // load an entire tenant's movement history into memory.
      `SELECT * FROM asset_movements WHERE ${where} ORDER BY created_at DESC LIMIT $${params.length + 1}`,
      [...params, normalizePaging(1, filter?.limit, { defaultLimit: maxExportRows(), maxLimit: maxExportRows() }).limit],
    );
    return rows;
  }

  /** Advanced search with date/user filters + pagination (Phase 11.4). */
  async searchAdvanced(tenantId: string, q: {
    status?: MovementStatus;
    movement_type?: MovementType;
    performed_by?: string;
    asset_id?: string;
    dateFrom?: string;
    dateTo?: string;
    page?: number;
    limit?: number;
  }): Promise<{ items: AssetMovement[]; total: number }> {
    const { limit, offset } = normalizePaging(q.page, q.limit, { defaultLimit: 20, maxLimit: maxExportRows() });
    const params: unknown[] = [tenantId];
    let where = `tenant_id = $1`;
    let idx = 2;
    if (q.status) { where += ` AND status = $${idx}`; params.push(q.status); idx++; }
    if (q.movement_type) { where += ` AND movement_type = $${idx}::movement_type`; params.push(q.movement_type); idx++; }
    if (q.performed_by) { where += ` AND performed_by = $${idx}::uuid`; params.push(q.performed_by); idx++; }
    if (q.asset_id) { where += ` AND asset_id = $${idx}::uuid`; params.push(q.asset_id); idx++; }
    if (q.dateFrom) { where += ` AND created_at >= $${idx}::timestamptz`; params.push(q.dateFrom); idx++; }
    if (q.dateTo) { where += ` AND created_at <= $${idx}::timestamptz`; params.push(q.dateTo); idx++; }
    const { rows } = await this.db.query<AssetMovement>(
      `SELECT * FROM asset_movements WHERE ${where} ORDER BY created_at DESC LIMIT $${idx} OFFSET $${idx+1}`,
      [...params, limit, offset],
    );
    const { rows: countRows } = await this.db.query<{ c: string }>(`SELECT count(*) AS c FROM asset_movements WHERE ${where}`, params);
    return { items: rows, total: Number(countRows[0]?.c ?? 0) };
  }

  async setStatus(id: string, tenantId: string, status: MovementStatus, approverId: string): Promise<AssetMovement | null> {
    const { rows } = await this.db.query<AssetMovement>(
      `UPDATE asset_movements SET
         status = $3::text,
         approved_by = CASE WHEN $3::text = 'approved' THEN $4::uuid ELSE approved_by END,
         approved_at = CASE WHEN $3::text = 'approved' THEN now() ELSE approved_at END
       WHERE id = $1 AND tenant_id = $2
       RETURNING *`,
      [id, tenantId, status, approverId],
    );
    return rows[0] ?? null;
  }

  async hasPending(id: string, assetId: string, tenantId: string, type: MovementType, excludeId?: string): Promise<boolean> {
    const { rows } = await this.db.query<{ c: string }>(
      `SELECT count(*) AS c FROM asset_movements
       WHERE asset_id = $1 AND tenant_id = $2 AND movement_type = $3::movement_type AND status = 'pending'
         AND ($4::uuid IS NULL OR id <> $4::uuid)`,
      [assetId, tenantId, type, excludeId ?? null],
    );
    return Number(rows[0]?.c ?? 0) > 0;
  }

  async findByInventoryRecord(recordId: string, tenantId: string): Promise<AssetMovement | null> {
    const { rows } = await this.db.query<AssetMovement>(
      `SELECT * FROM asset_movements
       WHERE inventory_record_id = $1 AND tenant_id = $2
       ORDER BY created_at DESC LIMIT 1`,
      [recordId, tenantId],
    );
    return rows[0] ?? null;
  }

  async listByInventoryCycle(cycleId: string, tenantId: string): Promise<AssetMovement[]> {
    const { rows } = await this.db.query<AssetMovement>(
      `SELECT * FROM asset_movements
       WHERE inventory_cycle_id = $1 AND tenant_id = $2
       ORDER BY created_at DESC LIMIT $3`,
      [cycleId, tenantId, maxExportRows()],
    );
    return rows;
  }
}
