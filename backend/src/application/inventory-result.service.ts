/**
 * InventoryResultService — calculation engine.
 * Compares snapshot vs actual using the v_inventory_result view (ADL-006).
 * Does NOT duplicate calculation logic — it consumes the DB view.
 * Reference: db/migrations v_inventory_result · BR-INV-*
 */
import { Inject, Injectable } from '@nestjs/common';
import { DatabasePort } from '../core/ports/database.port';
import { CyclePort, ResultPort } from '../core/ports/inventory.port';
import { InventoryRecordResult, InventorySummary } from '../core/entities/inventory.entity';
import { CYCLE_PORT, DATABASE_PORT, RESULT_PORT } from '../core/ports/tokens';
import { assessLocationAnomaly, calculateSimilarity, normalizeText } from './asset-algorithms';

export interface MobileInventorySnapshotRecord {
  record_id: string;
  asset_id: string;
  asset_code: string;
  asset_name: string;
  expected_location_id: string | null;
  expected_location: string | null;
  expected_location_path: string | null;
  actual_location_id: string | null;
  actual_location: string | null;
  expected_quantity: number | null;
  actual_quantity: number | null;
  expected_status_id: string | null;
  actual_status_id: string | null;
  expected_employee_id: string | null;
  actual_employee_id: string | null;
  result: InventoryRecordResult['result'];
  inventory_date: string | null;
  notes: string | null;
  is_verified: boolean;
  added_during_cycle: boolean;
  updated_at: Date;
}

@Injectable()
export class InventoryResultService {
  constructor(
    @Inject(CYCLE_PORT) private readonly cycles: CyclePort,
    @Inject(RESULT_PORT) private readonly results: ResultPort,
    @Inject(DATABASE_PORT) private readonly db: DatabasePort,
  ) {}

  /** Summary for a cycle (expected/found/missing/extra/variance/completion). */
  async getSummary(cycleId: string, tenantId: string): Promise<InventorySummary> {
    await this.db.setTenant(tenantId);
    const cycle = await this.cycles.findById(cycleId, tenantId);
    if (!cycle) throw new Error('CYCLE_NOT_FOUND');
    const s = await this.results.getSummary(cycleId, tenantId);
    return {
      cycle_id: cycleId,
      status: cycle.status,
      expected_assets: Number(s.expected_assets),
      inventoried: Number(s.inventoried),
      found: Number(s.matched),
      missing: Number(s.missing),
      extra: Number(s.surplus),
      deficit: Number(s.deficit),
      transferred: Number(s.transferred),
      not_inventoried: Number(s.not_inventoried),
      variance: Number(s.variance),
      completion: Number(s.completion),
    };
  }

  /** Summary for the most recent cycle, or null if none exists. */
  async getSummaryForLatest(tenantId: string): Promise<InventorySummary | null> {
    await this.db.setTenant(tenantId);
    const cycles = await this.cycles.list(tenantId);
    if (cycles.length === 0) return null;
    // list is ordered by year DESC (latest first)
    const latest = cycles[0];
    return this.getSummary(latest.id, tenantId);
  }

  /** Per-record computed results for the most recent cycle, or [] if none exists. */
  async getResultsForLatest(tenantId: string): Promise<InventoryRecordResult[]> {
    await this.db.setTenant(tenantId);
    const cycles = await this.cycles.list(tenantId);
    if (cycles.length === 0) return [];
    // list is ordered by year DESC (latest first)
    return this.results.getResults(cycles[0].id, tenantId);
  }

  /** Per-record computed results (found/missing/transferred/...). */
  async getResults(cycleId: string, tenantId: string): Promise<InventoryRecordResult[]> {
    await this.db.setTenant(tenantId);
    const cycle = await this.cycles.findById(cycleId, tenantId);
    if (!cycle) throw new Error('CYCLE_NOT_FOUND');
    return this.results.getResults(cycleId, tenantId);
  }

  /**
   * Field-mobile download payload. The snapshot remains scoped to the selected
   * cycle and tenant; it includes only operational fields needed for offline
   * counting, never credentials or unrelated tenant data.
   *
   * Optional filters implement the location-centric worklist: a work location
   * (with or without descendants) and/or only records that are still uncounted.
   */
  async getMobileSnapshot(
    cycleId: string,
    tenantId: string,
    options: { locationId?: string | null; includeChildren?: boolean; uncountedOnly?: boolean } = {},
  ) {
    await this.db.setTenant(tenantId);
    const cycle = await this.cycles.findById(cycleId, tenantId);
    if (!cycle) throw new Error('CYCLE_NOT_FOUND');

    const filters: string[] = [];
    const params: unknown[] = [tenantId, cycleId];
    if (options.locationId) {
      params.push(options.locationId);
      const locationParam = `$${params.length}`;
      if (options.includeChildren === false) {
        filters.push(`ir.expected_location_id = ${locationParam}`);
      } else {
        // Text-equivalent of LTREE `<@`: the location itself plus its descendants.
        filters.push(`ir.expected_location_id IN (
          SELECT id FROM locations WHERE tenant_id = $1 AND (
            id = ${locationParam}
            OR path = (SELECT path FROM locations WHERE id = ${locationParam} AND tenant_id = $1)
            OR path LIKE (SELECT path FROM locations WHERE id = ${locationParam} AND tenant_id = $1) || '.%'
          )
        )`);
      }
    }
    if (options.uncountedOnly) filters.push('ir.actual_quantity IS NULL');

    const { rows } = await this.db.query<MobileInventorySnapshotRecord>(
      `SELECT
         ir.id AS record_id,
         ir.asset_id,
         a.base_asset_code AS asset_code,
         a.name AS asset_name,
         ir.expected_location_id,
         expected_location.name AS expected_location,
         expected_location.full_path AS expected_location_path,
         ir.actual_location_id,
         actual_location.name AS actual_location,
         ir.expected_quantity,
         ir.actual_quantity,
         ir.expected_status_id,
         ir.actual_status_id,
         ir.expected_employee_id,
         ir.actual_employee_id,
         result.result,
         ir.inventory_date,
         ir.notes,
         ir.is_verified,
         ir.added_during_cycle,
         ir.updated_at
       FROM inventory_records ir
       JOIN assets a ON a.id = ir.asset_id AND a.tenant_id = ir.tenant_id
       LEFT JOIN locations expected_location ON expected_location.id = ir.expected_location_id
       LEFT JOIN locations actual_location ON actual_location.id = ir.actual_location_id
       JOIN v_inventory_result result ON result.id = ir.id
       WHERE ir.tenant_id = $1 AND ir.cycle_id = $2
         ${filters.length ? `AND ${filters.join(' AND ')}` : ''}
       ORDER BY a.name ASC, a.full_asset_code ASC`,
      params,
    );

    return { cycle, records: rows };
  }

  /**
   * Location worklist: expected assets in one work location (optionally its
   * subtree), with a separate bucket for records that are still uncounted.
   */
  async getLocationWorklist(
    cycleId: string,
    tenantId: string,
    options: { locationId?: string | null; includeChildren?: boolean } = {},
  ) {
    const snapshot = await this.getMobileSnapshot(cycleId, tenantId, {
      locationId: options.locationId,
      includeChildren: options.includeChildren,
    });
    const uncounted = snapshot.records.filter((record) => record.actual_quantity === null);
    const counted = snapshot.records.filter((record) => record.actual_quantity !== null);
    return {
      cycle: snapshot.cycle,
      location_id: options.locationId ?? null,
      include_children: options.includeChildren !== false,
      total: snapshot.records.length,
      counted: counted.length,
      uncounted: uncounted.length,
      records: snapshot.records,
      uncounted_records: uncounted,
      counted_records: counted,
    };
  }

  /**
   * Quick match for the web/mobile scan box (P1-3). Resolves an exact printed
   * identifier (full/base code, barcode, serial or reference) to snapshot rows,
   * optionally limited to one work location and its subtree.
   */
  async matchRecord(
    cycleId: string,
    tenantId: string,
    code: string,
    options: { locationId?: string | null; includeChildren?: boolean } = {},
  ) {
    const worklist = await this.getLocationWorklist(cycleId, tenantId, {
      locationId: options.locationId,
      includeChildren: options.includeChildren,
    });
    const term = (code ?? '').trim();
    if (term.length === 0) {
      return { cycle: worklist.cycle, query: term, total: 0, records: [] };
    }
    const { rows } = await this.db.query<{ id: string }>(
      `SELECT id FROM assets
        WHERE tenant_id = $1 AND is_active = true
          AND (
            lower(coalesce(full_asset_code, '')) = lower($2)
            OR lower(coalesce(base_asset_code, '')) = lower($2)
            OR lower(coalesce(barcode, '')) = lower($2)
            OR lower(coalesce(serial_number, '')) = lower($2)
            OR lower(coalesce(reference_number, '')) = lower($2)
          )
        LIMIT 25`,
      [tenantId, term],
    );
    const assetIds = new Set(rows.map((row) => row.id));
    const records = worklist.records.filter((record) => assetIds.has(record.asset_id));
    return {
      cycle: worklist.cycle,
      query: term,
      location_id: options.locationId ?? null,
      include_children: options.includeChildren !== false,
      total: records.length,
      records,
    };
  }

  /** Distinct expected locations in a cycle, with counting progress per location. */
  async getLocationBreakdown(cycleId: string, tenantId: string) {
    await this.db.setTenant(tenantId);
    const cycle = await this.cycles.findById(cycleId, tenantId);
    if (!cycle) throw new Error('CYCLE_NOT_FOUND');
    const { rows } = await this.db.query<{
      id: string; name: string; path: string; full_path: string; level_number: number;
      expected: number; counted: number; uncounted: number; transferred: number;
    }>(
      `SELECT l.id, l.name, l.path, l.full_path, l.level_number,
              count(*)::int AS expected,
              count(*) FILTER (WHERE ir.actual_quantity IS NOT NULL)::int AS counted,
              count(*) FILTER (WHERE ir.actual_quantity IS NULL)::int AS uncounted,
              count(*) FILTER (
                WHERE ir.actual_quantity IS NOT NULL
                  AND ir.actual_location_id IS DISTINCT FROM ir.expected_location_id
              )::int AS transferred
       FROM inventory_records ir
       JOIN locations l ON l.id = ir.expected_location_id
       WHERE ir.tenant_id = $1 AND ir.cycle_id = $2
       GROUP BY l.id, l.name, l.path, l.full_path, l.level_number
       ORDER BY l.full_path ASC`,
      [tenantId, cycleId],
    );
    const { rows: unassignedRows } = await this.db.query<{ c: string }>(
      `SELECT count(*) AS c FROM inventory_records
       WHERE tenant_id = $1 AND cycle_id = $2 AND expected_location_id IS NULL`,
      [tenantId, cycleId],
    );
    return {
      cycle,
      locations: rows.map((row) => ({
        ...row,
        expected: Number(row.expected),
        counted: Number(row.counted),
        uncounted: Number(row.uncounted),
        transferred: Number(row.transferred),
      })),
      unassigned: Number(unassignedRows[0]?.c ?? 0),
    };
  }

  /**
   * L1 duplicate/similarity candidates for the field worklist. This is a
   * read-only warning: the collector still decides which asset is correct.
   */
  async getDuplicateCandidates(
    cycleId: string,
    tenantId: string,
    options: { assetId?: string | null; locationId?: string | null; includeChildren?: boolean; threshold?: number } = {},
  ) {
    const snapshot = await this.getMobileSnapshot(cycleId, tenantId, {
      locationId: options.locationId,
      includeChildren: options.includeChildren,
    });
    const targets = snapshot.records
      .filter((record) => !options.assetId || record.asset_id === options.assetId)
      .slice(0, 200);
    if (targets.length === 0) return { cycle: snapshot.cycle, items: [] };

    const { rows: assets } = await this.db.query<{
      id: string; name: string; base_asset_code: string | null; full_asset_code: string | null;
      serial_number: string | null; barcode: string | null; location_name: string | null;
    }>(
      `SELECT a.id, a.name, a.base_asset_code, a.full_asset_code, a.serial_number, a.barcode,
              l.full_path AS location_name
       FROM assets a
       LEFT JOIN locations l ON l.id = a.location_id
       WHERE a.tenant_id = $1 AND a.is_active = true
       ORDER BY a.name ASC
       LIMIT 5000`,
      [tenantId],
    );
    const threshold = Math.min(0.99, Math.max(0.5, options.threshold ?? 0.8));

    const items = targets.map((target) => {
      const targetAsset = assets.find((asset) => asset.id === target.asset_id);
      const targetName = targetAsset?.name ?? target.asset_name;
      const candidates = assets
        .filter((asset) => asset.id !== target.asset_id)
        .map((asset) => {
          const reasons: Array<'identifier_match' | 'name_similarity'> = [];
          if (
            (targetAsset?.barcode && asset.barcode && targetAsset.barcode === asset.barcode)
            || (targetAsset?.serial_number && asset.serial_number && targetAsset.serial_number === asset.serial_number)
            || (targetAsset?.base_asset_code && asset.base_asset_code && targetAsset.base_asset_code === asset.base_asset_code)
          ) reasons.push('identifier_match');
          const similarity = calculateSimilarity(targetName, asset.name);
          if (similarity >= threshold) reasons.push('name_similarity');
          if (reasons.length === 0) return null;
          return {
            asset_id: asset.id,
            asset_name: asset.name,
            asset_code: asset.base_asset_code ?? '',
            location: asset.location_name,
            similarity: reasons.includes('identifier_match') ? 1 : Number(similarity.toFixed(3)),
            reasons,
          };
        })
        .filter((candidate): candidate is NonNullable<typeof candidate> => candidate !== null)
        .sort((left, right) => right.similarity - left.similarity || normalizeText(left.asset_name).localeCompare(normalizeText(right.asset_name)))
        .slice(0, 5);
      return candidates.length ? {
        record_id: target.record_id,
        asset_id: target.asset_id,
        asset_name: target.asset_name,
        asset_code: target.asset_code,
        candidates,
      } : null;
    }).filter((item): item is NonNullable<typeof item> => item !== null);

    return { cycle: snapshot.cycle, items };
  }

  /**
   * L1 location assistant output. This endpoint is read-only: it exposes
   * explainable discrepancy suggestions for a reviewer, never changes asset
   * data and never creates a transfer movement.
   */
  async getLocationSuggestions(cycleId: string, tenantId: string) {
    const snapshot = await this.getMobileSnapshot(cycleId, tenantId);
    const suggestions = snapshot.records
      .map((record) => {
        const assessment = assessLocationAnomaly({
          expectedLocationId: record.expected_location_id,
          actualLocationId: record.actual_location_id,
          expectedQuantity: record.expected_quantity,
          actualQuantity: record.actual_quantity,
        });
        return assessment.isAnomaly ? {
          record_id: record.record_id,
          asset_id: record.asset_id,
          asset_code: record.asset_code,
          asset_name: record.asset_name,
          expected_location_id: record.expected_location_id,
          expected_location: record.expected_location,
          actual_location_id: record.actual_location_id,
          actual_location: record.actual_location,
          expected_quantity: record.expected_quantity,
          actual_quantity: record.actual_quantity,
          ...assessment,
        } : null;
      })
      .filter((suggestion): suggestion is NonNullable<typeof suggestion> => suggestion !== null);
    return { cycle: snapshot.cycle, suggestions };
  }
}
