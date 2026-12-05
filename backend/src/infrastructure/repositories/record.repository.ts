/**
 * RecordRepository — infrastructure implementation of RecordPort.
 * Reference: Data Dictionary (DOC-24) TB-RECORD · BR-INV-001/002/003
 * Result is COMPUTED via v_inventory_result (ADL-006), not stored.
 */
import { Inject, Injectable } from '@nestjs/common';
import { DatabasePort } from '../../core/ports/database.port';
import {
  InventoryRecord,
  InventoryRecordResult,
  CycleScope,
} from '../../core/entities/inventory.entity';
import { RecordPort, RecordInput, AttachRecordInput } from '../../core/ports/inventory.port';
import { DATABASE_PORT } from '../../core/ports/tokens';

const RESULT_SELECT = `
  SELECT ir.*,
         CASE
           WHEN ir.actual_quantity IS NULL THEN 'not_inventoried'
           WHEN ir.actual_quantity = 0 THEN 'missing'
           WHEN ir.actual_quantity < ir.expected_quantity THEN 'deficit'
           WHEN ir.actual_quantity > ir.expected_quantity THEN 'surplus'
           WHEN ir.actual_location_id IS DISTINCT FROM ir.expected_location_id THEN 'transferred'
           ELSE 'matched'
         END AS result
  FROM inventory_records ir`;

@Injectable()
export class RecordRepository implements RecordPort {
  constructor(@Inject(DATABASE_PORT) private readonly db: DatabasePort) {}

  /** Snapshot active assets into records (BR-INV-001), optionally scoped by location/category. */
  async createSnapshot(tenantId: string, cycleId: string, scope: CycleScope): Promise<number> {
    let where = `a.tenant_id = $1 AND a.is_active = true`;
    const params: unknown[] = [tenantId, cycleId];
    if (scope?.location_id) {
      params.push(scope.location_id);
      if (scope.include_descendants === false) {
        where += ` AND a.location_id = $${params.length}`;
      } else {
        // Text-equivalent of LTREE `<@` for the text `path` column (ADR-005; see asset.repository).
        where += ` AND a.location_id IN (
          SELECT id FROM locations WHERE tenant_id = $1 AND (
            path = (SELECT path FROM locations WHERE id = $${params.length})
            OR path LIKE (SELECT path FROM locations WHERE id = $${params.length}) || '.%'
          )
        )`;
      }
    }
    if (scope?.category_id) {
      params.push(scope.category_id);
      where += ` AND a.category_id = $${params.length}`;
    }
    const { rows } = await this.db.query<{ count: number }>(
      `WITH assets_to_snapshot AS (
         SELECT a.id, a.location_id, a.quantity, a.status_id, a.employee_id
         FROM assets a WHERE ${where}
       ),
       inserted AS (
         INSERT INTO inventory_records
           (tenant_id, cycle_id, asset_id,
            expected_location_id, expected_quantity, expected_status_id, expected_employee_id)
         SELECT $1, $2, a.id, a.location_id, a.quantity, a.status_id, a.employee_id
         FROM assets_to_snapshot a
         ON CONFLICT (cycle_id, asset_id) DO NOTHING
         RETURNING 1
       )
       SELECT count(*) AS count FROM inserted`,
      params,
    );
    return Number(rows[0]?.count ?? 0);
  }

  async updateRecord(recordId: string, tenantId: string, input: RecordInput, userId: string): Promise<InventoryRecord | null> {
    // Only fields explicitly present in the request are changed. This keeps
    // partial updates safe while allowing an explicit null to clear a value.
    const fields: Array<[keyof RecordInput, string]> = [
      ['actual_location_id', 'actual_location_id'],
      ['actual_quantity', 'actual_quantity'],
      ['actual_status_id', 'actual_status_id'],
      ['actual_employee_id', 'actual_employee_id'],
      ['notes', 'notes'],
    ];
    const setClauses = fields
      .filter(([key]) => Object.prototype.hasOwnProperty.call(input, key))
      .map(([, column], index) => `${column} = $${index + 2}`);
    const params: unknown[] = [recordId];
    for (const [key] of fields) {
      if (Object.prototype.hasOwnProperty.call(input, key)) {
        params.push(input[key]);
      }
    }
    const userParam = params.length + 1;
    const tenantParam = params.length + 2;
    setClauses.push(
      'inventory_date = now()::date',
      `inventory_by = $${userParam}::uuid`,
      'is_verified = false',
      'updated_at = now()',
    );
    params.push(userId, tenantId);

    const { rows } = await this.db.query<InventoryRecord>(
      `UPDATE inventory_records SET ${setClauses.join(', ')}
       WHERE id = $1 AND tenant_id = $${tenantParam}
       RETURNING *`,
      params,
    );
    return rows[0] ?? null;
  }

  async listByCycle(cycleId: string, tenantId: string): Promise<InventoryRecordResult[]> {
    const { rows } = await this.db.query<InventoryRecordResult>(
      `${RESULT_SELECT} WHERE ir.cycle_id = $1 AND ir.tenant_id = $2 ORDER BY ir.created_at`,
      [cycleId, tenantId],
    );
    return rows;
  }

  async findById(id: string, tenantId: string): Promise<InventoryRecord | null> {
    const { rows } = await this.db.query<InventoryRecord>(
      `SELECT * FROM inventory_records WHERE id = $1 AND tenant_id = $2 LIMIT 1`,
      [id, tenantId],
    );
    return rows[0] ?? null;
  }

  async findByAsset(cycleId: string, assetId: string, tenantId: string): Promise<InventoryRecord | null> {
    const { rows } = await this.db.query<InventoryRecord>(
      `SELECT * FROM inventory_records
       WHERE cycle_id = $1 AND asset_id = $2 AND tenant_id = $3
       LIMIT 1`,
      [cycleId, assetId, tenantId],
    );
    return rows[0] ?? null;
  }

  /**
   * Attach an asset that is not in the snapshot. It becomes an expected-0
   * record (a surplus when counted) and is flagged as added during the cycle.
   * The actual fields default to the asset's current values so "add and count"
   * works in one request; explicit values from the caller win.
   */
  async attachRecord(cycleId: string, tenantId: string, input: AttachRecordInput, userId: string): Promise<InventoryRecord | null> {
    const { rows } = await this.db.query<InventoryRecord>(
      `INSERT INTO inventory_records (
         tenant_id, cycle_id, asset_id,
         expected_location_id, expected_quantity, expected_status_id, expected_employee_id,
         actual_location_id, actual_quantity, actual_status_id, actual_employee_id,
         inventory_date, inventory_by, notes, added_during_cycle
       )
       SELECT
         $1, $2, a.id,
         a.location_id, 0, a.status_id, a.employee_id,
         COALESCE($4::uuid, a.location_id),
         COALESCE($5::int, a.quantity),
         COALESCE($6::uuid, a.status_id),
         COALESCE($7::uuid, a.employee_id),
         now()::date, $8::uuid, $9, true
       FROM assets a
       WHERE a.id = $3 AND a.tenant_id = $1 AND a.is_active = true
       ON CONFLICT (cycle_id, asset_id) DO NOTHING
       RETURNING *`,
      [
        tenantId,
        cycleId,
        input.asset_id,
        input.actual_location_id ?? null,
        input.actual_quantity ?? null,
        input.actual_status_id ?? null,
        input.actual_employee_id ?? null,
        userId,
        input.notes ?? null,
      ],
    );
    return rows[0] ?? null;
  }

  async setVerified(recordId: string, tenantId: string, verified: boolean, userId: string): Promise<InventoryRecord | null> {
    const { rows } = await this.db.query<InventoryRecord>(
      `UPDATE inventory_records SET
         is_verified = $3,
         verified_by = CASE WHEN $3 THEN $4::uuid ELSE NULL END,
         verified_date = CASE WHEN $3 THEN now() ELSE NULL END,
         updated_at = now()
       WHERE id = $1 AND tenant_id = $2
       RETURNING *`,
      [recordId, tenantId, verified, userId],
    );
    return rows[0] ?? null;
  }

  async countInventoried(cycleId: string, tenantId: string): Promise<number> {
    const { rows } = await this.db.query<{ c: string }>(
      `SELECT count(*) AS c FROM inventory_records
       WHERE cycle_id = $1 AND tenant_id = $2 AND actual_quantity IS NOT NULL`,
      [cycleId, tenantId],
    );
    return Number(rows[0]?.c ?? 0);
  }
}
