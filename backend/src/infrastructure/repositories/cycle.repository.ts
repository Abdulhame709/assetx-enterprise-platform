/**
 * CycleRepository — infrastructure implementation of CyclePort.
 * Reference: Data Dictionary (DOC-24) TB-CYCLE · BR-INV-001/002 · ADL-008 (per-tenant year)
 */
import { Inject, Injectable } from '@nestjs/common';
import { DatabasePort } from '../../core/ports/database.port';
import { CycleScope, InventoryCycle } from '../../core/entities/inventory.entity';
import { CyclePort } from '../../core/ports/inventory.port';
import { DATABASE_PORT } from '../../core/ports/tokens';

@Injectable()
export class CycleRepository implements CyclePort {
  constructor(@Inject(DATABASE_PORT) private readonly db: DatabasePort) {}

  async create(tenantId: string, year: number, scope?: CycleScope): Promise<InventoryCycle> {
    // Persist the snapshot scope so the field client can recover the work
    // location later (the records themselves remain the immutable snapshot).
    // `all: false` is explicit for plan-merged cycles (many locations, no single
    // scope); otherwise the historical rule applies.
    const scopeAll = scope?.all !== undefined
      ? scope.all === true
      : (!scope?.location_id && !scope?.category_id);
    const { rows } = await this.db.query<InventoryCycle>(
      `INSERT INTO inventory_cycles
         (tenant_id, year, status, scope_all, scope_location_id, scope_category_id, include_descendants)
       VALUES ($1, $2, 'new', $3, $4, $5, $6) RETURNING *`,
      [tenantId, year, scopeAll, scope?.location_id ?? null, scope?.category_id ?? null, scope?.include_descendants !== false],
    );
    return rows[0];
  }

  async findById(id: string, tenantId: string): Promise<InventoryCycle | null> {
    const { rows } = await this.db.query<InventoryCycle>(
      `SELECT * FROM inventory_cycles WHERE id = $1 AND tenant_id = $2 LIMIT 1`,
      [id, tenantId],
    );
    return rows[0] ?? null;
  }

  async findByYear(tenantId: string, year: number): Promise<InventoryCycle | null> {
    const { rows } = await this.db.query<InventoryCycle>(
      `SELECT * FROM inventory_cycles WHERE tenant_id = $1 AND year = $2 LIMIT 1`,
      [tenantId, year],
    );
    return rows[0] ?? null;
  }

  async list(tenantId: string): Promise<InventoryCycle[]> {
    const { rows } = await this.db.query<InventoryCycle>(
      `SELECT * FROM inventory_cycles WHERE tenant_id = $1 ORDER BY year DESC`,
      [tenantId],
    );
    return rows;
  }

  async updateStatus(id: string, tenantId: string, status: InventoryCycle['status'], setEnd = false): Promise<InventoryCycle | null> {
    const { rows } = await this.db.query<InventoryCycle>(
      `UPDATE inventory_cycles SET
         status = $3::cycle_status,
         start_date = CASE WHEN $4 THEN COALESCE(start_date, now()::date) ELSE start_date END,
         end_date = CASE WHEN $3::cycle_status = 'closed' THEN now()::date ELSE end_date END,
         updated_at = now()
       WHERE id = $1 AND tenant_id = $2
       RETURNING *`,
      [id, tenantId, status, setEnd],
    );
    return rows[0] ?? null;
  }

  async deleteOpen(id: string, tenantId: string): Promise<boolean> {
    const { rows } = await this.db.query(
      `DELETE FROM inventory_cycles WHERE id = $1 AND tenant_id = $2 AND status <> 'closed' RETURNING id`,
      [id, tenantId],
    );
    return rows.length > 0;
  }

  async existsYear(tenantId: string, year: number, excludeId?: string): Promise<boolean> {
    const { rows } = await this.db.query<{ c: string }>(
      `SELECT count(*) AS c FROM inventory_cycles
       WHERE tenant_id = $1 AND year = $2 AND ($3::uuid IS NULL OR id <> $3::uuid)`,
      [tenantId, year, excludeId ?? null],
    );
    return Number(rows[0]?.c ?? 0) > 0;
  }
}
