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
  applyPlanPresentation, FieldInventoryPlanController, planOrientation,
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
});
