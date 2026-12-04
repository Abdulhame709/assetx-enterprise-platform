/**
 * InventoryController — Inventory Cycle & Record APIs.
 * Reference: API Spec (DOC-10) §7 · FRS FR-INV-* · BR-INV-*
 * RBAC: Administrator (full) · Asset Manager (create/manage) · Auditor (read+verify)
 */
import {
  Body, Controller, Delete, Get, Param, Patch, Post, Query, UseGuards,
} from '@nestjs/common';
import { CycleService } from '../../application/cycle.service';
import { RecordService } from '../../application/record.service';
import { InventoryResultService } from '../../application/inventory-result.service';
import { InventoryProposalService } from '../../application/inventory-proposal.service';
import { InventoryInsightService } from '../../application/ai/inventory-insight.service';
import { AuthGuard } from '../../common/guards/auth.guard';
import { TenantGuard } from '../../common/guards/tenant.guard';
import { PermissionGuard } from '../../common/guards/permission.guard';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { CurrentUser, RequestUser } from '../../common/decorators/current-user.decorator';
import { assertUuid, assertOptionalUuid } from '../../common/utils/uuid';
import {
  CreateCycleDto, RecordResultDto, UpdateRecordDto, VerifyRecordDto, InventorySyncDto, AttachRecordDto,
} from '../dto/inventory.dto';

/** Largest offline batch accepted by POST cycles/:id/sync (mobile sends 100 per request). */
const MAX_SYNC_BATCH = 100;

@Controller('inventory')
@UseGuards(AuthGuard, TenantGuard, PermissionGuard)
export class InventoryController {
  constructor(
    private readonly cycles: CycleService,
    private readonly records: RecordService,
    private readonly results: InventoryResultService,
    private readonly proposals: InventoryProposalService,
    private readonly insights: InventoryInsightService,
  ) {}

  /** Query flags accept true/false/1/0; anything else keeps the safe default. */
  private flag(value: unknown, fallback: boolean): boolean {
    if (value === undefined || value === null || value === '') return fallback;
    return value === true || value === 'true' || value === '1' || value === 1;
  }

  // ---- Cycles ----
  @Post('cycles')
  @RequirePermission('inventory.create')
  create(@Body() dto: CreateCycleDto, @CurrentUser() user: RequestUser) {
    assertOptionalUuid(dto.scope?.location_id);
    assertOptionalUuid(dto.scope?.category_id);
    return this.cycles.create(user.tenant_id, dto.year, {
      all: dto.scope?.all,
      location_id: dto.scope?.location_id,
      category_id: dto.scope?.category_id,
    });
  }

  @Get('cycles')
  @RequirePermission('inventory.view')
  list(@CurrentUser() user: RequestUser) {
    return this.cycles.list(user.tenant_id);
  }

  @Get('cycles/:id')
  @RequirePermission('inventory.view')
  getById(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    assertUuid(id);
    return this.cycles.getById(id, user.tenant_id);
  }

  /** Delete a not-yet-closed cycle (wrong data / created by mistake). */
  @Delete('cycles/:id')
  @RequirePermission('inventory.create')
  remove(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    assertUuid(id);
    return this.cycles.delete(id, user.tenant_id, user.sub);
  }

  @Patch('cycles/:id/start')
  @RequirePermission('inventory.execute')
  start(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    assertUuid(id);
    return this.cycles.start(id, user.tenant_id);
  }

  @Patch('cycles/:id/close')
  @RequirePermission('inventory.close')
  close(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    assertUuid(id);
    return this.cycles.close(id, user.tenant_id);
  }

  // ---- Summary / results ----
  @Get('cycles/:id/summary')
  @RequirePermission('inventory.view')
  summary(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    assertUuid(id);
    return this.results.getSummary(id, user.tenant_id);
  }

  @Get('cycles/:id/results')
  @RequirePermission('inventory.view')
  getResults(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    assertUuid(id);
    return this.results.getResults(id, user.tenant_id);
  }

  /** Download a minimal cycle snapshot for the offline-first field mobile client. */
  @Get('cycles/:id/mobile-snapshot')
  @RequirePermission('inventory.view')
  mobileSnapshot(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    assertUuid(id);
    return this.results.getMobileSnapshot(id, user.tenant_id);
  }

  /** Read-only L1 assistant suggestions; review and movement approval stay human-led. */
  @Get('cycles/:id/location-suggestions')
  @RequirePermission({ permissions: ['inventory.view', 'ai.use'], mode: 'ALL' })
  locationSuggestions(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    assertUuid(id);
    return this.results.getLocationSuggestions(id, user.tenant_id);
  }

  /** Location-centric field workflow: choose a work location and see expected assets. */
  @Get('cycles/:id/locations')
  @RequirePermission('inventory.view')
  locations(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    assertUuid(id);
    return this.results.getLocationBreakdown(id, user.tenant_id);
  }

  @Get('cycles/:id/worklist')
  @RequirePermission('inventory.view')
  worklist(
    @Param('id') id: string,
    @Query('location_id') locationId: string | undefined,
    @Query('include_children') includeChildren: string | undefined,
    @CurrentUser() user: RequestUser,
  ) {
    assertUuid(id);
    assertOptionalUuid(locationId);
    return this.results.getLocationWorklist(id, user.tenant_id, {
      locationId: locationId ?? null,
      includeChildren: this.flag(includeChildren, true),
    });
  }

  /** L1 duplicate/similarity warning for one asset or a whole work location. */
  @Get('cycles/:id/duplicates')
  @RequirePermission('inventory.view')
  duplicates(
    @Param('id') id: string,
    @Query('asset_id') assetId: string | undefined,
    @Query('location_id') locationId: string | undefined,
    @Query('include_children') includeChildren: string | undefined,
    @Query('threshold') threshold: string | undefined,
    @CurrentUser() user: RequestUser,
  ) {
    assertUuid(id);
    assertOptionalUuid(assetId);
    assertOptionalUuid(locationId);
    const parsedThreshold = threshold === undefined ? undefined : Number(threshold);
    return this.results.getDuplicateCandidates(id, user.tenant_id, {
      assetId: assetId ?? null,
      locationId: locationId ?? null,
      includeChildren: this.flag(includeChildren, true),
      ...(Number.isFinite(parsedThreshold) ? { threshold: parsedThreshold } : {}),
    });
  }

  /** Pending transfer proposals created from this cycle's field counts. */
  @Get('cycles/:id/transfer-proposals')
  @RequirePermission('inventory.view')
  transferProposals(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    assertUuid(id);
    return this.proposals.listByCycle(id, user.tenant_id);
  }

  /** L1 report assistance: explainable summary of the cycle discrepancies. */
  @Get('cycles/:id/insights')
  @RequirePermission({ permissions: ['inventory.view', 'ai.use'], mode: 'ALL' })
  cycleInsights(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    assertUuid(id);
    return this.insights.generate(id, user.tenant_id, user.sub);
  }

  // ---- Offline field synchronization ----
  @Post('cycles/:id/sync')
  @RequirePermission('inventory.execute')
  async sync(@Param('id') id: string, @Body() dto: InventorySyncDto, @CurrentUser() user: RequestUser) {
    assertUuid(id);
    const mutations = Array.isArray(dto?.mutations) ? dto.mutations : [];
    // Never drop mutations silently: an oversized batch is rejected as a whole
    // (the mobile client already sends batches of at most MAX_SYNC_BATCH).
    if (mutations.length > MAX_SYNC_BATCH) throw new Error('SYNC_BATCH_TOO_LARGE');
    // Sequential on purpose: several edits of one record must apply in queue order.
    const results: Array<Record<string, unknown>> = [];
    for (const mutation of mutations) {
      try {
        assertUuid(mutation.record_id);
        assertUuid(mutation.asset_id);
        const applied = await this.records.sync(
          id,
          mutation.record_id,
          user.tenant_id,
          mutation.asset_id,
          mutation.mutation_id,
          mutation.base_updated_at,
          mutation.payload,
          user.sub,
        );
        results.push({
          mutation_id: mutation.mutation_id,
          record_id: mutation.record_id,
          status: 'synced' as const,
          updated_at: applied.updated_at,
          ...(applied.replayed ? { replayed: true } : {}),
          ...(applied.proposal ? { proposal: applied.proposal } : {}),
        });
      } catch (error) {
        const code = error instanceof Error ? error.message : 'SYNC_FAILED';
        results.push({
          mutation_id: mutation?.mutation_id,
          record_id: mutation?.record_id,
          status: code === 'SYNC_CONFLICT' ? 'conflict' as const : 'error' as const,
          code,
        });
      }
    }
    return { cycle_id: id, results };
  }

  // ---- Records ----
  @Post('cycles/:id/records')
  @RequirePermission('inventory.execute')
  record(@Param('id') id: string, @Body() dto: RecordResultDto, @CurrentUser() user: RequestUser) {
    assertUuid(id);
    assertUuid(dto.asset_id);
    assertOptionalUuid(dto.actual_location_id);
    assertOptionalUuid(dto.actual_status_id);
    assertOptionalUuid(dto.actual_employee_id);
    return this.records.record(id, user.tenant_id, dto.asset_id, {
      actual_location_id: dto.actual_location_id,
      actual_quantity: dto.actual_quantity,
      actual_status_id: dto.actual_status_id,
      actual_employee_id: dto.actual_employee_id,
      notes: dto.notes,
    }, user.sub);
  }

  /**
   * Attach an asset that is not in the snapshot (new asset found on site or an
   * active asset outside the cycle scope). It is stored as an expected-0,
   * added-during-cycle record; the asset master itself is not rewritten.
   */
  @Post('cycles/:id/records/attach')
  @RequirePermission('inventory.execute')
  attach(@Param('id') id: string, @Body() dto: AttachRecordDto, @CurrentUser() user: RequestUser) {
    assertUuid(id);
    assertUuid(dto.asset_id);
    assertOptionalUuid(dto.actual_location_id);
    assertOptionalUuid(dto.actual_status_id);
    assertOptionalUuid(dto.actual_employee_id);
    return this.records.attach(id, user.tenant_id, {
      asset_id: dto.asset_id,
      actual_location_id: dto.actual_location_id,
      actual_quantity: dto.actual_quantity,
      actual_status_id: dto.actual_status_id,
      actual_employee_id: dto.actual_employee_id,
      notes: dto.notes,
    }, user.sub);
  }

  /** Quick match: resolve a scanned/typed code to snapshot rows (P1-3). */
  @Get('cycles/:id/records/match')
  @RequirePermission('inventory.view')
  matchRecord(
    @Param('id') id: string,
    @Query('code') code: string | undefined,
    @Query('location_id') locationId: string | undefined,
    @Query('include_children') includeChildren: string | undefined,
    @CurrentUser() user: RequestUser,
  ) {
    assertUuid(id);
    assertOptionalUuid(locationId);
    return this.results.matchRecord(id, user.tenant_id, code ?? '', {
      locationId: locationId ?? null,
      includeChildren: this.flag(includeChildren, true),
    });
  }

  @Get('cycles/:id/records')
  @RequirePermission('inventory.view')
  listRecords(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    assertUuid(id);
    return this.records.listByCycle(id, user.tenant_id);
  }

  @Patch('records/:id')
  @RequirePermission('inventory.execute')
  updateRecord(@Param('id') id: string, @Body() dto: UpdateRecordDto, @CurrentUser() user: RequestUser) {
    assertUuid(id);
    assertOptionalUuid(dto.actual_location_id);
    assertOptionalUuid(dto.actual_status_id);
    assertOptionalUuid(dto.actual_employee_id);
    return this.records.update(id, user.tenant_id, dto, user.sub);
  }

  @Patch('records/:id/verify')
  @RequirePermission('inventory.verify')
  verify(@Param('id') id: string, @Body() dto: VerifyRecordDto, @CurrentUser() user: RequestUser) {
    assertUuid(id);
    return this.records.verify(id, user.tenant_id, dto.verified, user.sub);
  }

  /**
   * Human-confirmed transfer proposal. Creates a pending transfer movement
   * linked to the record; approving it remains a separate movement action.
   */
  @Post('records/:id/transfer-proposal')
  @RequirePermission('movement.create')
  createTransferProposal(
    @Param('id') id: string,
    @Body() dto: { reason?: string | null } | undefined,
    @CurrentUser() user: RequestUser,
  ) {
    assertUuid(id);
    return this.proposals.propose(id, user.tenant_id, user.sub, dto?.reason);
  }
}
