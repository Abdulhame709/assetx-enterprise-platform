/**
 * Regression: the request-body parameter must not emit the imported `@Body`
 * decorator as its metatype. The global ValidationPipe (whitelist +
 * forbidNonWhitelisted) would then validate the decorator function as a DTO and
 * reject every property — which is exactly what happened when the local type
 * alias was named `Body`.
 */
import 'reflect-metadata';
import { Body, BadRequestException } from '@nestjs/common';
import {
  applyPlanPresentation, FieldInventoryPlanController, planBlankRowsByPath, planOrientation,
  planPresentationColumns, savedPlanOrientation,
} from '../src/api/field-inventory/field-inventory-plan.controller';
import { EMPTY_FIELD_INVENTORY_PRESENTATION, FieldInventoryPlan } from '../src/core/entities/field-inventory-plan.entity';

describe('FieldInventoryPlanController — request body metadata', () => {
  it.each(['counts', 'create', 'update'])('%s() receives a plain object body', (method) => {
    const types: unknown[] = Reflect.getMetadata(
      'design:paramtypes',
      FieldInventoryPlanController.prototype,
      method,
    );
    expect(Array.isArray(types)).toBe(true);
    expect(types).not.toContain(Body);
    expect(types).toContain(Object);
  });
});

describe('FieldInventoryPlanController — print orientation', () => {
  it('accepts portrait, landscape and auto', () => {
    expect(planOrientation('portrait')).toBe('portrait');
    expect(planOrientation('landscape')).toBe('landscape');
    expect(planOrientation('auto')).toBe('auto');
  });

  it('keeps the tenant default when the query parameter is absent', () => {
    expect(planOrientation(undefined)).toBeUndefined();
  });

  it('rejects unknown values instead of printing the wrong layout', () => {
    expect(() => planOrientation('sideways')).toThrow(BadRequestException);
  });
});

describe('FieldInventoryPlanController — saved Phase 3 layout', () => {
  const planWith = (presentation: Partial<FieldInventoryPlan['presentation']> = {}): FieldInventoryPlan => ({
    id: 'p1', tenant_id: 't1', title: 'Plan', planned_date: '2026-12-03',
    include_sub_locations: false, hidden_columns: [], status: 'ready', notes: null,
    cycle_id: null, approved_at: null, approved_by: null, approved_assets: 0,
    created_by: null, created_at: new Date(), updated_at: new Date(),
    presentation: { ...EMPTY_FIELD_INVENTORY_PRESENTATION, ...presentation },
  });

  it('prints only visible columns, in the saved order', () => {
    const columns = planPresentationColumns(planWith({
      columns: [
        { key: 'name', visible: true },
        { key: 'notes', visible: false },
        { key: 'base_asset_code', visible: true },
        { key: 'not_a_column', visible: true },
      ],
    }).presentation);
    expect(columns).toEqual([
      { key: 'name', order: 0 },
      { key: 'base_asset_code', order: 1 },
    ]);
  });

  it('applies only an explicit saved orientation', () => {
    expect(savedPlanOrientation(planWith({ orientation: 'landscape' }))).toBe('landscape');
    expect(savedPlanOrientation(planWith({ orientation: 'portrait' }))).toBe('portrait');
    expect(savedPlanOrientation(planWith({ orientation: 'auto' }))).toBeUndefined();
  });

  it('maps row height, rows per page and totals onto the export context', () => {
    const meta = {};
    applyPlanPresentation(meta, planWith({ row_height: 'tall', rows_per_page: 12, show_totals: true }));
    expect(meta).toEqual({ rowHeight: 34, rowsPerPage: 12, showTotals: true });
  });

  it("keeps the report-designer font size while the plan's row height wins", () => {
    const meta = { fontSize: 12, rowHeight: 34 };
    applyPlanPresentation(meta, planWith({ row_height: 'compact', rows_per_page: 0, show_totals: false }));
    expect(meta).toEqual({ fontSize: 12, rowHeight: 22, showTotals: false });
  });

  it('applies saved font size, exact row height and column widths', () => {
    const meta = {};
    applyPlanPresentation(meta, planWith({
      font_size: 11,
      row_height_points: 30,
      column_widths: { name: 40, notes: 20 },
    }));
    expect(meta).toEqual({
      rowHeight: 30,
      showTotals: false,
      fontSize: 11,
      columnWidths: { name: 40, notes: 20 },
    });
  });

  it('leaves the designer defaults alone when the plan stored 0 (legacy plans)', () => {
    const meta = { fontSize: 12, rowHeight: 34 };
    applyPlanPresentation(meta, planWith({
      font_size: 0,
      row_height_points: 0,
      row_height: 'compact',
      column_widths: {},
    }));
    expect(meta).toEqual({ fontSize: 12, rowHeight: 22, showTotals: false });
  });

  it('maps per-location blank line counts by full path', () => {
    const plan = planWith({ blank_rows: { l1: 3, l2: 0, l3: 5 } });
    plan.locations = [
      { location_id: 'l1', path_snapshot: null, sort_order: 0, name: 'A', full_path: 'A', current_path: 'A', is_active: true, moved: false },
      { location_id: 'l2', path_snapshot: null, sort_order: 1, name: 'B', full_path: 'B', current_path: 'B', is_active: true, moved: false },
      { location_id: 'l3', path_snapshot: null, sort_order: 2, name: 'C', full_path: 'C', current_path: 'C', is_active: true, moved: false },
    ];
    expect(planBlankRowsByPath(plan)).toEqual({ A: 3, C: 5 });
  });
});
