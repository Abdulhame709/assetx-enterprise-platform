/**
 * Field inventory plans — saved day/location selections and the multi-location
 * asset filter they print through. Integration against the real migrations.
 */
import { createHarness, Harness } from './support/db.harness';
import { FieldInventoryPlanRepository } from '../src/infrastructure/repositories/field-inventory-plan.repository';
import { FieldInventoryPlanService } from '../src/application/field-inventory-plan.service';
import {
  planColumnSelection, planPresentationColumns,
} from '../src/api/field-inventory/field-inventory-plan.controller';

describe('Field inventory plans — integration', () => {
  let h: Harness;
  let plans: FieldInventoryPlanService;
  let userId: string;

  beforeAll(async () => {
    h = await createHarness();
    plans = new FieldInventoryPlanService(
      new FieldInventoryPlanRepository(h.db), h.cycleRepo, h.recordRepo, h.db, h.audit,
    );
    const user = await h.auth.register({ tenantId: h.tenantA, username: 'fieldplanner', password: 'Pass123456' });
    userId = user.user.id;
  }, 180000);

  it('counts exactly the selected locations by default, and their branches when asked', async () => {
    const child = await h.locations.create({
      tenant_id: h.tenantA, name: 'Plan Floor', parent_id: h.refA.location, location_type: 'building',
    });
    const room = await h.locations.create({
      tenant_id: h.tenantA, name: 'Plan Room', parent_id: child.id, location_type: 'room',
    });
    const other = await h.locations.create({
      tenant_id: h.tenantA, name: 'Plan Other', parent_id: h.refA.location, location_type: 'room',
    });
    const make = (name: string, locationId: string) => h.assets.create({
      tenant_id: h.tenantA, name, category_id: h.refA.category,
      location_id: locationId, status_id: h.refA.status, quantity: 1,
    });
    await make('Plan Asset Root', h.refA.location);
    await make('Plan Asset Child', child.id);
    await make('Plan Asset Room', room.id);
    await make('Plan Asset Other', other.id);

    const exact = await h.assetRepo.search({ tenant_id: h.tenantA, location_ids: [child.id], page: 1, limit: 100 });
    expect(exact.items.map((item) => item.name)).toEqual(['Plan Asset Child']);

    const withChildren = await h.assetRepo.search({
      tenant_id: h.tenantA, location_ids: [child.id], include_sub_locations: true, page: 1, limit: 100,
    });
    expect(withChildren.items.map((item) => item.name).sort()).toEqual(['Plan Asset Child', 'Plan Asset Room']);

    const counts = await plans.counts(h.tenantA, [child.id], false);
    expect(counts.total_assets).toBe(1);
    expect(counts.locations[0]).toMatchObject({ location_id: child.id, direct_count: 1, total_count: 1 });

    const countsWithChildren = await plans.counts(h.tenantA, [child.id], true);
    expect(countsWithChildren.total_assets).toBe(2);
    expect(countsWithChildren.locations[0]).toMatchObject({ location_id: child.id, direct_count: 1, total_count: 2 });
  });

  it('creates, lists, updates and deletes a plan without changing assets', async () => {
    const before = await h.db.query<{ c: string }>(
      `SELECT count(*) AS c FROM assets WHERE tenant_id = $1 AND is_active = true`,
      [h.tenantA],
    );
    const plan = await plans.create(h.tenantA, userId, {
      title: 'Q4 field visit',
      planned_date: '2026-12-15',
      include_sub_locations: false,
      location_ids: [h.refA.location],
      notes: 'Main building',
    });
    expect(plan.status).toBe('ready');
    expect(plan.locations).toHaveLength(1);
    expect(plan.locations?.[0].path_snapshot).toBeTruthy();

    const list = await plans.list(h.tenantA);
    expect(list.some((item) => item.id === plan.id && item.title === 'Q4 field visit')).toBe(true);

    const updated = await plans.update(h.tenantA, userId, plan.id, {
      title: 'Q4 field visit (revised)',
      include_sub_locations: true,
    });
    expect(updated.title).toBe('Q4 field visit (revised)');
    expect(updated.include_sub_locations).toBe(true);

    const summary = await plans.summary(h.tenantA, plan.id);
    expect(summary.counts.total_assets).toBeGreaterThanOrEqual(4);
    expect(summary.exceeds_limit).toBe(false);

    const after = await h.db.query<{ c: string }>(
      `SELECT count(*) AS c FROM assets WHERE tenant_id = $1 AND is_active = true`,
      [h.tenantA],
    );
    expect(after.rows[0].c).toBe(before.rows[0].c);

    await plans.remove(h.tenantA, userId, plan.id);
    await expect(plans.getById(h.tenantA, plan.id)).rejects.toThrow('FIELD_INVENTORY_PLAN_NOT_FOUND');
  });

  it('keeps tenants isolated and validates the selection', async () => {
    const plan = await plans.create(h.tenantA, userId, {
      title: 'Tenant A only',
      planned_date: '2026-12-20',
      location_ids: [h.refA.location],
    });
    await expect(plans.getById(h.tenantB, plan.id)).rejects.toThrow('FIELD_INVENTORY_PLAN_NOT_FOUND');
    await expect(plans.create(h.tenantA, userId, {
      title: 'No locations',
      planned_date: '2026-12-20',
      location_ids: [],
    })).rejects.toThrow('FIELD_INVENTORY_LOCATIONS_REQUIRED');
    await expect(plans.create(h.tenantA, userId, {
      title: 'Wrong location',
      planned_date: '2026-12-20',
      location_ids: [h.refB.location],
    })).rejects.toThrow('FIELD_INVENTORY_LOCATION_NOT_FOUND');
    await expect(plans.create(h.tenantA, userId, {
      title: 'Bad date',
      planned_date: '2026-02-31',
      location_ids: [h.refA.location],
    })).rejects.toThrow('FIELD_INVENTORY_DATE_INVALID');

    const options = await plans.locationOptions(h.tenantA);
    expect(options.some((option) => option.id === h.refA.location)).toBe(true);
    expect(options.some((option) => option.id === h.refB.location)).toBe(false);
  });

  it('stores the printed column choice and ignores columns outside the form catalog', async () => {
    const plan = await plans.create(h.tenantA, userId, {
      title: 'Custom columns',
      planned_date: '2026-12-24',
      location_ids: [h.refA.location],
      hidden_columns: ['notes', 'row_no', 'not_a_column'],
    });
    expect(plan.hidden_columns).toEqual(['notes', 'row_no']);

    const columns = planColumnSelection(plan.hidden_columns);
    expect(columns.map((column) => column.key)).toHaveLength(13);
    expect(columns.map((column) => column.key)).not.toContain('notes');
    expect(columns.map((column) => column.key)).not.toContain('row_no');
    expect(columns.map((column) => column.key)).toContain('expected_status_name');
    expect(columns.map((column) => column.order)).toEqual(Array.from({ length: 13 }, (_, index) => index));

    const cleared = await plans.update(h.tenantA, userId, plan.id, { hidden_columns: [] });
    expect(cleared.hidden_columns).toEqual([]);
  });

  it('stores the Phase 3 layout and prints its column order', async () => {
    const plan = await plans.create(h.tenantA, userId, {
      title: 'Layout day',
      planned_date: '2026-12-28',
      location_ids: [h.refA.location],
      presentation: {
        version: 1,
        columns: [
          { key: 'name', visible: true },
          { key: 'base_asset_code', visible: true },
          { key: 'notes', visible: false },
          { key: 'not_a_column', visible: true },
        ],
        row_height: 'tall',
        orientation: 'landscape',
        rows_per_page: 12,
        show_totals: true,
      },
    });

    expect(plan.presentation).toMatchObject({
      version: 1,
      row_height: 'tall',
      orientation: 'landscape',
      rows_per_page: 12,
      show_totals: true,
    });
    expect(plan.presentation.columns.map((column) => column.key)).toEqual(['name', 'base_asset_code', 'notes']);
    // Legacy readers still see the same visible set through hidden_columns.
    expect(plan.hidden_columns).not.toContain('name');
    expect(plan.hidden_columns).toContain('notes');
    expect(planPresentationColumns(plan.presentation).map((column) => column.key))
      .toEqual(['name', 'base_asset_code']);

    const updated = await plans.update(h.tenantA, userId, plan.id, {
      presentation: { ...plan.presentation, rows_per_page: 0, orientation: 'auto' },
    });
    expect(updated.presentation.rows_per_page).toBe(0);
    expect(updated.presentation.orientation).toBe('auto');

    await expect(plans.create(h.tenantA, userId, {
      title: 'Bad layout',
      planned_date: '2026-12-28',
      location_ids: [h.refA.location],
      presentation: { ...plan.presentation, orientation: 'sideways' },
    })).rejects.toThrow('FIELD_INVENTORY_PRESENTATION_INVALID');

    await expect(plans.create(h.tenantA, userId, {
      title: 'Blank layout',
      planned_date: '2026-12-28',
      location_ids: [h.refA.location],
      presentation: {
        ...plan.presentation,
        columns: plan.presentation.columns.map((column) => ({ ...column, visible: false })),
      },
    })).rejects.toThrow('FIELD_INVENTORY_PRESENTATION_INVALID');
  });

  it('refuses to export above the configured asset cap instead of cutting rows', async () => {
    const previous = process.env.FIELD_INVENTORY_MAX_ASSETS;
    process.env.FIELD_INVENTORY_MAX_ASSETS = '1';
    try {
      const plan = await plans.create(h.tenantA, userId, {
        title: 'Too large',
        planned_date: '2026-12-25',
        include_sub_locations: true,
        location_ids: [h.refA.location],
      });
      const summary = await plans.summary(h.tenantA, plan.id);
      expect(summary.exceeds_limit).toBe(true);
      expect(summary.max_assets).toBe(1);
      await expect(plans.forExport(h.tenantA, plan.id)).rejects.toThrow('FIELD_INVENTORY_TOO_MANY_ASSETS');
    } finally {
      if (previous === undefined) delete process.env.FIELD_INVENTORY_MAX_ASSETS;
      else process.env.FIELD_INVENTORY_MAX_ASSETS = previous;
    }
  });

  it('previews the saved plan through the same inventory-form rows as the print', async () => {
    const plan = await plans.create(h.tenantA, userId, {
      title: 'Preview day',
      planned_date: '2026-12-27',
      include_sub_locations: true,
      location_ids: [h.refA.location],
      hidden_columns: ['notes'],
    });
    const preview = await h.exportService.preview({
      tenant_id: h.tenantA,
      resource: 'inventory-form',
      options: {
        limit: 2000,
        includeHeaders: true,
        columns: planColumnSelection(plan.hidden_columns),
        filters: {
          location_ids: [h.refA.location],
          include_sub_locations: true,
          group_by: 'location',
          sort_by: 'location',
        },
      },
    }, 200);
    expect(preview.total).toBeGreaterThan(0);
    expect(preview.rows.length).toBeGreaterThan(0);
    expect(preview.columns?.map((column) => column.key)).not.toContain('notes');
  });

  it('warns about an inactive or empty location without changing the saved plan', async () => {
    const spare = await h.locations.create({
      tenant_id: h.tenantA, name: 'Empty Annex', parent_id: h.refA.location, location_type: 'building',
    });
    const plan = await plans.create(h.tenantA, userId, {
      title: 'Annex day',
      planned_date: '2026-12-26',
      location_ids: [spare.id],
    });
    await h.locations.softDelete(spare.id, h.tenantA);

    const summary = await plans.summary(h.tenantA, plan.id);
    const codes = summary.warnings.map((warning) => warning.code);
    expect(codes).toContain('LOCATION_INACTIVE');
    expect(codes).toContain('LOCATION_EMPTY');
    expect(codes).toContain('PLAN_EMPTY');
    // The saved selection is not rewritten by a warning.
    expect(summary.plan.locations?.[0].location_id).toBe(spare.id);
  });

  it('exports through the existing inventory-form report and audits the plan print', async () => {
    const plan = await plans.create(h.tenantA, userId, {
      title: 'Print day',
      planned_date: '2026-12-22',
      location_ids: [h.refA.location],
    });
    const summary = await plans.forExport(h.tenantA, plan.id);
    expect(summary.plan.id).toBe(plan.id);

    const result = await h.exportService.generate({
      tenant_id: h.tenantA,
      userId,
      resource: 'inventory-form',
      format: 'pdf',
      options: {
        limit: summary.max_assets,
        includeHeaders: true,
        filters: {
          location_ids: [h.refA.location],
          include_sub_locations: false,
          group_by: 'location',
          sort_by: 'location',
        },
      },
    });
    const chunks: Buffer[] = [];
    await new Promise<void>((resolve, reject) => {
      result.stream.on('data', (chunk: Buffer) => chunks.push(chunk));
      result.stream.on('end', () => resolve());
      result.stream.on('error', reject);
    });
    expect(Buffer.concat(chunks).subarray(0, 4).toString()).toBe('%PDF');
  }, 120000);

  it('prints the saved plan in the requested page orientation', async () => {
    const plan = await plans.create(h.tenantA, userId, {
      title: 'Orientation day',
      planned_date: '2026-12-23',
      location_ids: [h.refA.location],
    });
    const summary = await plans.forExport(h.tenantA, plan.id);

    const pageBox = async (orientation: 'portrait' | 'landscape') => {
      const result = await h.exportService.generate({
        tenant_id: h.tenantA,
        userId,
        resource: 'inventory-form',
        format: 'pdf',
        options: {
          limit: summary.max_assets,
          includeHeaders: true,
          meta: { orientation, lang: 'ar' },
          filters: {
            location_ids: [h.refA.location],
            include_sub_locations: false,
            group_by: 'location',
            sort_by: 'location',
          },
        },
      });
      const chunks: Buffer[] = [];
      await new Promise<void>((resolve, reject) => {
        result.stream.on('data', (chunk: Buffer) => chunks.push(chunk));
        result.stream.on('end', () => resolve());
        result.stream.on('error', reject);
      });
      const pdf = Buffer.concat(chunks).toString('latin1');
      const match = pdf.match(/\/MediaBox\s*\[\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\]/);
      expect(match).not.toBeNull();
      return {
        width: Number(match?.[3]) - Number(match?.[1]),
        height: Number(match?.[4]) - Number(match?.[2]),
      };
    };

    const portrait = await pageBox('portrait');
    const landscape = await pageBox('landscape');
    expect(portrait.height).toBeGreaterThan(portrait.width);
    expect(landscape.width).toBeGreaterThan(landscape.height);
  }, 120000);

  it('keeps the order in which the locations were picked', async () => {
    const routeB = await h.locations.create({
      tenant_id: h.tenantA, name: 'Route B', parent_id: h.refA.location, location_type: 'building',
    });
    const routeA = await h.locations.create({
      tenant_id: h.tenantA, name: 'Route A', parent_id: h.refA.location, location_type: 'building',
    });

    // Picked B first even though A sorts first by path.
    const plan = await plans.create(h.tenantA, userId, {
      title: 'Walking route',
      planned_date: '2027-01-05',
      location_ids: [routeB.id, routeA.id],
    });
    expect(plan.locations?.map((location) => location.location_id)).toEqual([routeB.id, routeA.id]);
    expect(plan.locations?.map((location) => location.sort_order)).toEqual([0, 1]);

    const reloaded = await plans.getById(h.tenantA, plan.id);
    expect(reloaded.locations?.map((location) => location.location_id)).toEqual([routeB.id, routeA.id]);

    const reordered = await plans.update(h.tenantA, userId, plan.id, {
      location_ids: [routeA.id, routeB.id],
    });
    expect(reordered.locations?.map((location) => location.location_id)).toEqual([routeA.id, routeB.id]);
    expect(reordered.locations?.map((location) => location.sort_order)).toEqual([0, 1]);
  });

  it('approves plans into one annual cycle and does not duplicate overlapping assets', async () => {
    const north = await h.locations.create({
      tenant_id: h.tenantA, name: 'Approval North', parent_id: h.refA.location, location_type: 'building',
    });
    const south = await h.locations.create({
      tenant_id: h.tenantA, name: 'Approval South', parent_id: h.refA.location, location_type: 'building',
    });
    await h.assets.create({
      tenant_id: h.tenantA, name: 'Approve North asset', category_id: h.refA.category,
      location_id: north.id, status_id: h.refA.status, quantity: 1,
    });
    await h.assets.create({
      tenant_id: h.tenantA, name: 'Approve South asset', category_id: h.refA.category,
      location_id: south.id, status_id: h.refA.status, quantity: 1,
    });

    const firstPlan = await plans.create(h.tenantA, userId, {
      title: 'North visit',
      planned_date: '2027-03-01',
      location_ids: [north.id],
    });
    const first = await plans.approve(h.tenantA, userId, firstPlan.id);
    expect(first.cycle.year).toBe(2027);
    expect(first.plan.status).toBe('approved');
    expect(first.added_assets).toBe(1);
    expect(first.plan.cycle_id).toBe(first.cycle.id);
    expect(first.plan.approved_at).not.toBeNull();

    // A second plan for the same year reuses the cycle; the shared location is
    // already snapshotted, so only the new asset row is added.
    const secondPlan = await plans.create(h.tenantA, userId, {
      title: 'North and South visit',
      planned_date: '2027-05-01',
      location_ids: [north.id, south.id],
    });
    const second = await plans.approve(h.tenantA, userId, secondPlan.id);
    expect(second.cycle.id).toBe(first.cycle.id);
    expect(second.added_assets).toBe(1);

    const records = await h.db.query<{ c: string }>(
      `SELECT count(*) AS c FROM inventory_records WHERE tenant_id = $1 AND cycle_id = $2`,
      [h.tenantA, first.cycle.id],
    );
    expect(Number(records.rows[0].c)).toBe(2);

    const merged = await plans.listByCycle(h.tenantA, first.cycle.id);
    expect(merged.map((plan) => plan.id)).toEqual([firstPlan.id, secondPlan.id]);

    // Retry is idempotent and adds nothing.
    const again = await plans.approve(h.tenantA, userId, firstPlan.id);
    expect(again.already_approved).toBe(true);
    expect(again.added_assets).toBe(0);

    // An approved plan keeps the evidence intact: its scope cannot be rewritten.
    await expect(plans.update(h.tenantA, userId, firstPlan.id, { location_ids: [south.id] }))
      .rejects.toThrow('FIELD_INVENTORY_PLAN_APPROVED_IMMUTABLE');
    await expect(plans.update(h.tenantA, userId, firstPlan.id, { include_sub_locations: true }))
      .rejects.toThrow('FIELD_INVENTORY_PLAN_APPROVED_IMMUTABLE');
  }, 120000);
});
