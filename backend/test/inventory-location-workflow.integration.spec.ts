/**
 * Integration tests — location-centric field inventory (P1-1).
 *
 * Covers: persisted cycle scope, per-location worklist, the sync default of the
 * expected location, duplicate warnings, and inventory-linked transfer
 * proposals (human-confirmed, one per record, never applied automatically).
 */
import { createHarness, Harness } from './support/db.harness';

describe('Inventory location workflow — integration', () => {
  let h: Harness;
  let userId: string;
  let parentId: string;
  let childId: string;
  let siblingId: string;
  let cycleId: string;
  let parentAssetId: string;
  let childAssetId: string;
  let siblingAssetId: string;

  beforeAll(async () => {
    h = await createHarness();
    const user = await h.auth.register({ tenantId: h.tenantA, username: 'fielduser', password: 'Pass123456' });
    userId = user.user.id;

    parentId = h.refA.location;
    const child = await h.locations.create({ tenant_id: h.tenantA, name: 'Floor One', parent_id: parentId, location_type: 'room' });
    const sibling = await h.locations.create({ tenant_id: h.tenantA, name: 'Floor Two', parent_id: parentId, location_type: 'room' });
    childId = child.id;
    siblingId = sibling.id;

    const parentAsset = await h.assets.create({
      tenant_id: h.tenantA, name: 'Parent Laptop', category_id: h.refA.category,
      location_id: parentId, status_id: h.refA.status, quantity: 1,
    });
    const childAsset = await h.assets.create({
      tenant_id: h.tenantA, name: 'Floor One Laptop', category_id: h.refA.category,
      location_id: childId, status_id: h.refA.status, quantity: 1,
    });
    const siblingAsset = await h.assets.create({
      tenant_id: h.tenantA, name: 'Floor Two Laptop', category_id: h.refA.category,
      location_id: siblingId, status_id: h.refA.status, quantity: 1,
    });
    parentAssetId = parentAsset.id;
    childAssetId = childAsset.id;
    siblingAssetId = siblingAsset.id;

    const created = await h.cycles.create(h.tenantA, 2050, { location_id: parentId, include_descendants: true });
    cycleId = created.cycle.id;
    await h.cycles.start(cycleId, h.tenantA);
  }, 180000);

  it('persists the snapshot scope on the cycle', async () => {
    const cycle = await h.cycles.getById(cycleId, h.tenantA);
    expect(cycle!.scope_location_id).toBe(parentId);
    expect(cycle!.include_descendants).toBe(true);
    expect(cycle!.scope_all).toBe(false);
  });

  it('returns a per-location worklist with a separate uncounted bucket', async () => {
    const all = await h.inventoryResult.getLocationWorklist(cycleId, h.tenantA, { locationId: parentId });
    expect(all.total).toBe(3);
    expect(all.uncounted).toBe(3);
    expect(all.uncounted_records.map((record) => record.asset_id).sort())
      .toEqual([parentAssetId, childAssetId, siblingAssetId].sort());

    const onlyChild = await h.inventoryResult.getLocationWorklist(cycleId, h.tenantA, {
      locationId: childId, includeChildren: false,
    });
    expect(onlyChild.total).toBe(1);
    expect(onlyChild.records[0].asset_id).toBe(childAssetId);
  });

  it('breaks progress down by expected location and exposes the materialized path', async () => {
    const breakdown = await h.inventoryResult.getLocationBreakdown(cycleId, h.tenantA);
    const child = breakdown.locations.find((location) => location.id === childId);
    expect(child).toBeDefined();
    expect(child!.path).toBeTruthy();
    expect(child!.expected).toBe(1);
    expect(child!.counted).toBe(0);
    expect(child!.uncounted).toBe(1);
  });

  it('defaults the actual location to the expected location on sync (no false transfer)', async () => {
    const rows = await h.records.listByCycle(cycleId, h.tenantA);
    const row = rows.find((record) => record.asset_id === parentAssetId)!;
    const applied = await h.records.sync(
      cycleId, row.id, h.tenantA, row.asset_id, 'location-default-1',
      new Date(row.updated_at).toISOString(), { actual_quantity: 1 }, userId,
    );
    expect(applied.replayed).toBe(false);

    const updatedRows = await h.db.query<{ actual_location_id: string | null }>(
      'SELECT actual_location_id FROM inventory_records WHERE id = $1 AND tenant_id = $2', [row.id, h.tenantA],
    );
    expect(updatedRows.rows[0].actual_location_id).toBe(parentId);
    const results = await h.inventoryResult.getResults(cycleId, h.tenantA);
    expect(results.find((record) => record.asset_id === parentAssetId)!.result).toBe('matched');
  });

  it('creates one linked pending transfer proposal and never moves the asset', async () => {
    const rows = await h.records.listByCycle(cycleId, h.tenantA);
    const row = rows.find((record) => record.asset_id === childAssetId)!;
    const base = new Date(row.updated_at).toISOString();
    const applied = await h.records.sync(
      cycleId, row.id, h.tenantA, row.asset_id, 'location-mismatch-1', base,
      { actual_quantity: 1, actual_location_id: siblingId }, userId,
    );
    expect(applied.replayed).toBe(false);

    const proposal = await h.inventoryProposals.propose(row.id, h.tenantA, userId, 'field mismatch');
    expect(proposal.replayed).toBe(false);
    expect(proposal.movement.status).toBe('pending');
    expect(proposal.movement.movement_type).toBe('transfer');
    expect(proposal.movement.inventory_cycle_id).toBe(cycleId);
    expect(proposal.movement.inventory_record_id).toBe(row.id);
    expect(proposal.movement.from_location_id).toBe(childId);
    expect(proposal.movement.to_location_id).toBe(siblingId);

    const replayed = await h.inventoryProposals.propose(row.id, h.tenantA, userId);
    expect(replayed.replayed).toBe(true);
    expect(replayed.movement.id).toBe(proposal.movement.id);

    // The asset keeps its expected location until a human approves the movement.
    const asset = await h.db.query<{ location_id: string }>(
      'SELECT location_id FROM assets WHERE id = $1 AND tenant_id = $2', [childAssetId, h.tenantA],
    );
    expect(asset.rows[0].location_id).toBe(childId);
    const listed = await h.inventoryProposals.listByCycle(cycleId, h.tenantA);
    expect(listed.map((movement) => movement.id)).toContain(proposal.movement.id);
  });

  it('creates the proposal in the same offline sync mutation when requested', async () => {
    const rows = await h.records.listByCycle(cycleId, h.tenantA);
    const row = rows.find((record) => record.asset_id === siblingAssetId)!;
    const applied = await h.records.sync(
      cycleId, row.id, h.tenantA, row.asset_id, 'location-mismatch-offline-1',
      new Date(row.updated_at).toISOString(),
      { actual_quantity: 1, actual_location_id: parentId, propose_transfer: true, transfer_reason: 'offline field count' },
      userId,
    );
    expect(applied.proposal?.status).toBe('created');
    expect(applied.proposal?.movement_id).toBeTruthy();

    const proposal = await h.inventoryProposals.propose(row.id, h.tenantA, userId);
    expect(proposal.replayed).toBe(true);
  });

  it('flags similar and duplicate assets as read-only warnings', async () => {
    await h.assets.create({
      tenant_id: h.tenantA, name: 'Floor One Lapto', category_id: h.refA.category,
      location_id: childId, status_id: h.refA.status, quantity: 1,
    });
    const duplicates = await h.inventoryResult.getDuplicateCandidates(cycleId, h.tenantA, {
      assetId: childAssetId, threshold: 0.8,
    });
    const group = duplicates.items.find((item) => item.asset_id === childAssetId);
    expect(group).toBeDefined();
    expect(group!.candidates.length).toBeGreaterThan(0);
    expect(group!.candidates[0].reasons.length).toBeGreaterThan(0);
  });

  it('quick match resolves a barcode or base code inside the work location', async () => {
    await h.db.query(`UPDATE assets SET barcode = 'INV-BARCODE-1' WHERE id = $1 AND tenant_id = $2`, [childAssetId, h.tenantA]);
    const byBarcode = await h.inventoryResult.matchRecord(cycleId, h.tenantA, 'inv-barcode-1');
    expect(byBarcode.total).toBe(1);
    expect(byBarcode.records[0].asset_id).toBe(childAssetId);

    const base = await h.db.query<{ base_asset_code: string }>(
      `SELECT base_asset_code FROM assets WHERE id = $1 AND tenant_id = $2`, [childAssetId, h.tenantA],
    );
    const byCode = await h.inventoryResult.matchRecord(cycleId, h.tenantA, base.rows[0].base_asset_code);
    expect(byCode.total).toBe(1);
    expect(byCode.records[0].asset_id).toBe(childAssetId);

    const wrongLocation = await h.inventoryResult.matchRecord(cycleId, h.tenantA, 'INV-BARCODE-1', {
      locationId: siblingId, includeChildren: false,
    });
    expect(wrongLocation.total).toBe(0);
  });
});
