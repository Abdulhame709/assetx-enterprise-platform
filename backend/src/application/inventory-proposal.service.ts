/**
 * InventoryProposalService — human-confirmed transfer proposals from a field count.
 *
 * A proposal is a pending `transfer` movement linked to the inventory cycle and
 * record that produced it. Nothing is applied to the asset until the normal
 * movement approval flow runs; retries and offline replays return the original
 * proposal because the database allows one movement per inventory record.
 *
 * Reference: FR-FLD-* · docs/Field-Inventory-Location-Workflow-Spec.md
 */
import { Inject, Injectable } from '@nestjs/common';
import { DatabasePort } from '../core/ports/database.port';
import { CyclePort, RecordPort } from '../core/ports/inventory.port';
import { AssetMovement } from '../core/entities/movement.entity';
import { CYCLE_PORT, DATABASE_PORT, RECORD_PORT } from '../core/ports/tokens';
import { MovementService } from './movement.service';
import { AuditService } from './audit.service';
import { AUDIT_EVENTS } from '../core/constants/audit-events';

export const FIELD_INVENTORY_MISMATCH_REASON = 'field_inventory_location_mismatch';

export interface TransferProposalResult {
  movement: AssetMovement;
  replayed: boolean;
}

@Injectable()
export class InventoryProposalService {
  constructor(
    @Inject(CYCLE_PORT) private readonly cycles: CyclePort,
    @Inject(RECORD_PORT) private readonly records: RecordPort,
    @Inject(DATABASE_PORT) private readonly db: DatabasePort,
    private readonly movements: MovementService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Create (or reuse) the pending transfer proposal for one inventory record.
   * The expected location is the snapshot `from`; the observed location is `to`.
   */
  async propose(recordId: string, tenantId: string, userId: string | null, reason?: string | null): Promise<TransferProposalResult> {
    await this.db.setTenant(tenantId);
    const record = await this.records.findById(recordId, tenantId);
    if (!record) throw new Error('RECORD_NOT_FOUND');
    const cycle = await this.cycles.findById(record.cycle_id, tenantId);
    if (!cycle) throw new Error('CYCLE_NOT_FOUND');
    if (cycle.status === 'closed') throw new Error('CYCLE_CLOSED');
    if (record.actual_quantity === null) throw new Error('RECORD_NOT_COUNTED');
    if (!record.actual_location_id) throw new Error('ACTUAL_LOCATION_REQUIRED');
    if (record.actual_location_id === record.expected_location_id) throw new Error('SAME_LOCATION');

    const existing = await this.movements.getByInventoryRecord(record.id, tenantId);
    if (existing) return { movement: existing, replayed: true };

    const movement = await this.movements.create(tenantId, {
      tenant_id: tenantId,
      asset_id: record.asset_id,
      movement_type: 'transfer',
      inventory_cycle_id: cycle.id,
      inventory_record_id: record.id,
      from_location_id: record.expected_location_id,
      to_location_id: record.actual_location_id,
      from_employee_id: record.expected_employee_id,
      to_employee_id: record.actual_employee_id,
      to_status_id: record.actual_status_id,
      quantity: record.actual_quantity ?? record.expected_quantity,
      reason: reason?.trim() || FIELD_INVENTORY_MISMATCH_REASON,
      reference_number: `INV-${cycle.year}`,
      performed_by: userId,
    });

    await this.audit.log({
      tenant_id: tenantId, userId,
      action: AUDIT_EVENTS.INVENTORY_TRANSFER_PROPOSED,
      entity: 'inventory', entityId: record.id,
      metadata: {
        movement_id: movement.id,
        cycle_id: cycle.id,
        asset_id: record.asset_id,
        from_location_id: record.expected_location_id,
        to_location_id: record.actual_location_id,
        reason: FIELD_INVENTORY_MISMATCH_REASON,
      },
    }).catch(() => undefined);

    return { movement, replayed: false };
  }

  /** All proposals created from a cycle, newest first. */
  async listByCycle(cycleId: string, tenantId: string): Promise<AssetMovement[]> {
    await this.db.setTenant(tenantId);
    const cycle = await this.cycles.findById(cycleId, tenantId);
    if (!cycle) throw new Error('CYCLE_NOT_FOUND');
    return this.movements.listByInventoryCycle(cycleId, tenantId);
  }
}
