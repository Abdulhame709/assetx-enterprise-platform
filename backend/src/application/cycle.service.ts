/**
 * CycleService — application use cases for inventory cycles (ENT-CYCLE).
 * Reference: FRS FR-INV-* · Business Rules BR-INV-001/002 · ADL-008
 * State machine: new (Draft) → in_progress (Running) → closed (Closed/Completed).
 */
import { Inject, Injectable } from '@nestjs/common';
import { DatabasePort } from '../core/ports/database.port';
import { CyclePort, RecordPort } from '../core/ports/inventory.port';
import { InventoryCycle, CycleStatus, CycleScope } from '../core/entities/inventory.entity';
import { CYCLE_PORT, DATABASE_PORT, RECORD_PORT } from '../core/ports/tokens';
import { AuditService } from './audit.service';
import { AUDIT_EVENTS } from '../core/constants/audit-events';
import { EventBus } from '../core/events/event-bus';
import { DOMAIN_EVENTS } from '../core/events/event-types';
import { EVENT_BUS } from '../core/ports/tokens';

const ALLOWED_TRANSITIONS: Record<CycleStatus, CycleStatus[]> = {
  new: ['in_progress'],
  in_progress: ['closed'],
  closed: [], // terminal — BR-INV-002
};

@Injectable()
export class CycleService {
  constructor(
    @Inject(CYCLE_PORT) private readonly cycles: CyclePort,
    @Inject(RECORD_PORT) private readonly records: RecordPort,
    @Inject(DATABASE_PORT) private readonly db: DatabasePort,
    private readonly audit: AuditService,
    @Inject(EVENT_BUS) private readonly bus: EventBus,
  ) {}

  /** Create a cycle and snapshot active assets (BR-INV-001). */
  async create(tenantId: string, year: number, scope: CycleScope): Promise<{ cycle: InventoryCycle; snapshotCount: number }> {
    await this.db.setTenant(tenantId);
    if (!year || year < 2000 || year > 2100) throw new Error('INVALID_YEAR');
    if (await this.cycles.existsYear(tenantId, year)) throw new Error('CYCLE_YEAR_EXISTS');
    const cycle = await this.cycles.create(tenantId, year, scope);
    const snapshotCount = await this.records.createSnapshot(tenantId, cycle.id, scope);
    await this.audit.log({
      tenant_id: tenantId, userId: null,
      action: AUDIT_EVENTS.INVENTORY_CREATED, entity: 'inventory', entityId: cycle.id,
      metadata: { year, snapshotCount },
    }).catch(() => undefined);
    return { cycle, snapshotCount };
  }

  async getById(id: string, tenantId: string): Promise<InventoryCycle | null> {
    await this.db.setTenant(tenantId);
    return this.cycles.findById(id, tenantId);
  }

  async list(tenantId: string): Promise<InventoryCycle[]> {
    await this.db.setTenant(tenantId);
    return this.cycles.list(tenantId);
  }

  /** Delete a cycle that has not been closed (e.g. created with wrong data). Closed cycles are permanent records. */
  async delete(id: string, tenantId: string, userId: string | null): Promise<{ deleted: true }> {
    await this.db.setTenant(tenantId);
    const cycle = await this.cycles.findById(id, tenantId);
    if (!cycle) throw new Error('CYCLE_NOT_FOUND');
    if (cycle.status === 'closed') throw new Error('CYCLE_CLOSED_CANNOT_DELETE');
    if (!(await this.cycles.deleteOpen(id, tenantId))) throw new Error('CYCLE_CLOSED_CANNOT_DELETE');
    await this.audit.log({
      tenant_id: tenantId, userId,
      action: AUDIT_EVENTS.INVENTORY_DELETED, entity: 'inventory', entityId: id,
      metadata: { year: cycle.year, status: cycle.status },
    }).catch(() => undefined);
    return { deleted: true };
  }

  /** Start (new → in_progress). */
  async start(id: string, tenantId: string): Promise<InventoryCycle> {
    await this.db.setTenant(tenantId);
    return this.transition(id, tenantId, 'in_progress');
  }

  /** Close (in_progress → closed). Terminal — BR-INV-002. */
  async close(id: string, tenantId: string): Promise<InventoryCycle> {
    await this.db.setTenant(tenantId);
    return this.transition(id, tenantId, 'closed');
  }

  private async transition(id: string, tenantId: string, to: CycleStatus): Promise<InventoryCycle> {
    const cycle = await this.cycles.findById(id, tenantId);
    if (!cycle) throw new Error('CYCLE_NOT_FOUND');
    const allowed = ALLOWED_TRANSITIONS[cycle.status];
    if (!allowed.includes(to)) throw new Error('INVALID_CYCLE_TRANSITION');
    const updated = await this.cycles.updateStatus(id, tenantId, to, true);
    if (!updated) throw new Error('CYCLE_NOT_FOUND');
    await this.audit.log({
      tenant_id: tenantId, userId: null,
      action: to === 'in_progress' ? AUDIT_EVENTS.INVENTORY_STARTED : AUDIT_EVENTS.INVENTORY_CLOSED,
      entity: 'inventory', entityId: id,
      metadata: { from: cycle.status, to },
    }).catch(() => undefined);
    // Notify: inventory completed when closing
    if (to === 'closed') {
      this.bus.publish({
        event: DOMAIN_EVENTS.INVENTORY_COMPLETED,
        tenant_id: tenantId,
        entityId: id,
        payload: { cycle: String(cycle.year) },
      });
    } else {
      this.bus.publish({
        event: DOMAIN_EVENTS.INVENTORY_STARTED,
        tenant_id: tenantId,
        entityId: id,
        payload: { cycle: String(cycle.year) },
      });
    }
    return updated;
  }
}
