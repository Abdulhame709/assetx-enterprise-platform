/**
 * RecordService — application use cases for inventory records (ENT-RECORD).
 * Reference: FRS FR-INV and FR-FLD | Business Rules BR-INV-002/003 | ADL-006
 */
import { Inject, Injectable } from '@nestjs/common';
import { DatabasePort } from '../core/ports/database.port';
import { AssetPort } from '../core/ports/asset.port';
import { AttachRecordInput, CyclePort, RecordPort, RecordInput } from '../core/ports/inventory.port';
import { InventoryRecord, InventoryRecordResult, InventoryCycle } from '../core/entities/inventory.entity';
import { ASSET_PORT, CYCLE_PORT, DATABASE_PORT, RECORD_PORT } from '../core/ports/tokens';
import { AUDIT_EVENTS } from '../core/constants/audit-events';
import { AuditService } from './audit.service';
import { InventoryProposalService } from './inventory-proposal.service';

@Injectable()
export class RecordService {
  constructor(
    @Inject(CYCLE_PORT) private readonly cycles: CyclePort,
    @Inject(RECORD_PORT) private readonly records: RecordPort,
    @Inject(ASSET_PORT) private readonly assets: AssetPort,
    @Inject(DATABASE_PORT) private readonly db: DatabasePort,
    private readonly proposals: InventoryProposalService,
    private readonly audit: AuditService,
  ) {}

  private async assertWritable(cycle: InventoryCycle): Promise<void> {
    if (cycle.status === 'closed') throw new Error('CYCLE_CLOSED'); // BR-INV-002
  }

  /**
   * A count that omits actual_location on a never-counted record means "found in
   * the expected location". An explicit null remains a deliberate clear, and a
   * record that already has an actual location keeps it on a quantity-only edit.
   */
  private withDefaultLocation(input: RecordInput, rec: InventoryRecord): RecordInput {
    if (Object.prototype.hasOwnProperty.call(input, 'actual_location_id')) return input;
    if (!Object.prototype.hasOwnProperty.call(input, 'actual_quantity')) return input;
    if (rec.actual_location_id != null) return input;
    return { ...input, actual_location_id: rec.expected_location_id };
  }

  /** Create/inventory a record's actual result. Guards closed cycle. */
  async record(cycleId: string, tenantId: string, assetId: string, input: RecordInput, userId: string): Promise<InventoryRecord> {
    await this.db.setTenant(tenantId);
    const cycle = await this.cycles.findById(cycleId, tenantId);
    if (!cycle) throw new Error('CYCLE_NOT_FOUND');
    await this.assertWritable(cycle);

    // find the snapshot record for this asset (existing record), else ensure one exists
    const list = await this.records.listByCycle(cycleId, tenantId);
    const rec = list.find((r) => r.asset_id === assetId);
    if (!rec) throw new Error('ASSET_NOT_IN_CYCLE');
    const normalizedInput = this.withDefaultLocation(input, rec);
    const updated = await this.records.updateRecord(rec.id, tenantId, normalizedInput, userId);
    if (!updated) throw new Error('RECORD_NOT_FOUND');
    return updated;
  }

  /**
   * Link an active asset to a running cycle after the snapshot was created.
   * The record is marked `added_during_cycle` and uses expected_quantity = 0,
   * so a counted quantity is reported as a surplus rather than rewriting the
   * original snapshot. The operation is idempotent per (cycle, asset).
   */
  async attach(
    cycleId: string,
    tenantId: string,
    input: AttachRecordInput,
    userId: string,
  ): Promise<{ record: InventoryRecord; created: boolean }> {
    await this.db.setTenant(tenantId);
    const cycle = await this.cycles.findById(cycleId, tenantId);
    if (!cycle) throw new Error('CYCLE_NOT_FOUND');
    await this.assertWritable(cycle);

    if (input.actual_quantity != null && (!Number.isInteger(input.actual_quantity) || input.actual_quantity < 0)) {
      throw new Error('QUANTITY_INVALID');
    }

    const existing = await this.records.findByAsset(cycleId, input.asset_id, tenantId);
    if (existing) return { record: existing, created: false };

    const asset = await this.assets.findById(input.asset_id, tenantId);
    if (!asset) throw new Error('ASSET_NOT_FOUND');

    const record = await this.records.attachRecord(cycleId, tenantId, input, userId);
    if (!record) {
      // A concurrent request won the unique (cycle, asset) insert; return it.
      const raced = await this.records.findByAsset(cycleId, input.asset_id, tenantId);
      if (raced) return { record: raced, created: false };
      throw new Error('ATTACH_FAILED');
    }

    await this.audit.log({
      tenant_id: tenantId, userId,
      action: AUDIT_EVENTS.INVENTORY_RECORD_ADDED,
      entity: 'inventory', entityId: record.id,
      metadata: {
        cycle_id: cycleId,
        asset_id: input.asset_id,
        expected_quantity: 0,
        added_during_cycle: true,
      },
    }).catch(() => undefined);

    return { record, created: true };
  }

  /**
   * Apply one offline mutation exactly once.
   * - A mutation_id that was already applied returns its original result
   *   (a retry after a lost response is not a conflict and is not re-applied).
   * - The client must state which server version it edited (base_updated_at);
   *   the mutation is applied only while the record is still at that version.
   */
  async sync(
    cycleId: string,
    recordId: string,
    tenantId: string,
    assetId: string,
    mutationId: string,
    baseUpdatedAt: string | null | undefined,
    input: RecordInput,
    userId: string,
  ): Promise<{
    updated_at: string;
    replayed: boolean;
    proposal?: { status: 'created' | 'replayed' | 'skipped' | 'failed'; movement_id?: string; code?: string };
  }> {
    if (typeof mutationId !== 'string' || mutationId.length < 1 || mutationId.length > 128) {
      throw new Error('MUTATION_ID_INVALID');
    }
    await this.db.setTenant(tenantId);

    const prior = await this.db.query<{ record_id: string; cycle_id: string; applied_updated_at: Date | string }>(
      `SELECT record_id, cycle_id, applied_updated_at FROM sync_mutations
       WHERE tenant_id = $1 AND mutation_id = $2`,
      [tenantId, mutationId],
    );
    if (prior.rows[0]) {
      // The same id must always describe the same edit.
      if (prior.rows[0].record_id !== recordId || prior.rows[0].cycle_id !== cycleId) {
        throw new Error('MUTATION_ID_REUSED');
      }
      return { updated_at: new Date(prior.rows[0].applied_updated_at).toISOString(), replayed: true };
    }

    if (!baseUpdatedAt) throw new Error('BASE_VERSION_REQUIRED');
    const baseTime = new Date(baseUpdatedAt).getTime();
    if (Number.isNaN(baseTime)) throw new Error('BASE_VERSION_INVALID');

    const rec = await this.records.findById(recordId, tenantId);
    if (!rec) throw new Error('RECORD_NOT_FOUND');
    if (rec.cycle_id !== cycleId) throw new Error('CYCLE_RECORD_MISMATCH');
    if (rec.asset_id !== assetId) throw new Error('ASSET_RECORD_MISMATCH');
    if (new Date(rec.updated_at).getTime() !== baseTime) throw new Error('SYNC_CONFLICT');
    const cycle = await this.cycles.findById(rec.cycle_id, tenantId);
    if (!cycle) throw new Error('CYCLE_NOT_FOUND');
    await this.assertWritable(cycle);
    const normalizedInput = this.withDefaultLocation(input, rec);
    const updated = await this.records.updateRecord(recordId, tenantId, normalizedInput, userId);
    if (!updated) throw new Error('RECORD_NOT_FOUND');

    // A field confirmation may request a transfer proposal in the same offline
    // mutation. The count is never lost if the proposal cannot be created.
    let proposal: { status: 'created' | 'replayed' | 'skipped' | 'failed'; movement_id?: string; code?: string } | undefined;
    if (input.propose_transfer) {
      try {
        const result = await this.proposals.propose(recordId, tenantId, userId, input.transfer_reason);
        proposal = { status: result.replayed ? 'replayed' : 'created', movement_id: result.movement.id };
      } catch (error) {
        const code = error instanceof Error ? error.message : 'PROPOSAL_FAILED';
        proposal = {
          status: code === 'SAME_LOCATION' || code === 'DUPLICATE_PENDING' ? 'skipped' : 'failed',
          code,
        };
      }
    }

    await this.db.query(
      `INSERT INTO sync_mutations (tenant_id, mutation_id, cycle_id, record_id, user_id, applied_updated_at)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (tenant_id, mutation_id) DO NOTHING`,
      [tenantId, mutationId, cycleId, recordId, userId, updated.updated_at],
    );
    return {
      updated_at: new Date(updated.updated_at).toISOString(),
      replayed: false,
      ...(proposal ? { proposal } : {}),
    };
  }

  /** Get all records of a cycle with computed results. */
  async listByCycle(cycleId: string, tenantId: string): Promise<InventoryRecordResult[]> {
    await this.db.setTenant(tenantId);
    const cycle = await this.cycles.findById(cycleId, tenantId);
    if (!cycle) throw new Error('CYCLE_NOT_FOUND');
    return this.records.listByCycle(cycleId, tenantId);
  }

  /** Update a record by its own id (field-level). Guards closed cycle. */
  async update(recordId: string, tenantId: string, input: RecordInput, userId: string): Promise<InventoryRecord> {
    await this.db.setTenant(tenantId);
    const rec = await this.records.findById(recordId, tenantId);
    if (!rec) throw new Error('RECORD_NOT_FOUND');
    const cycle = await this.cycles.findById(rec.cycle_id, tenantId);
    if (!cycle) throw new Error('CYCLE_NOT_FOUND');
    await this.assertWritable(cycle);
    const updated = await this.records.updateRecord(recordId, tenantId, this.withDefaultLocation(input, rec), userId);
    if (!updated) throw new Error('RECORD_NOT_FOUND');
    return updated;
  }

  /** Verify/unverify a record (BR-INV-003). Closed cycle protection. */
  async verify(recordId: string, tenantId: string, verified: boolean, userId: string): Promise<InventoryRecord> {
    await this.db.setTenant(tenantId);
    const rec = await this.records.findById(recordId, tenantId);
    if (!rec) throw new Error('RECORD_NOT_FOUND');
    const cycle = await this.cycles.findById(rec.cycle_id, tenantId);
    if (!cycle) throw new Error('CYCLE_NOT_FOUND');
    await this.assertWritable(cycle);
    if (verified && rec.actual_quantity === null) throw new Error('CANNOT_VERIFY_UNINVENTORIED'); // BR-INV-003
    const updated = await this.records.setVerified(recordId, tenantId, verified, userId);
    if (!updated) throw new Error('RECORD_NOT_FOUND');
    return updated;
  }
}
