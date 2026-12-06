/**
 * FieldInventoryPlanController — saved field-inventory day/location selections.
 * RBAC reuses the inventory + export permissions (no new permission catalog):
 *   read/summary → inventory.view · create/update/delete → inventory.create
 *   print/export → export.inventory
 */
import {
  BadRequestException, Body, Controller, Delete, Get, Param, Patch, Post, Query, Res, UseGuards,
} from '@nestjs/common';
import { Response } from 'express';
import { Throttle } from '@nestjs/throttler';
import { FieldInventoryPlanService } from '../../application/field-inventory-plan.service';
import { ExportService } from '../../application/export.service';
import { ReportFilterInput, ReportMetaService } from '../../application/export/report-meta.service';
import { PREVIEW_ROWS, previewResponse } from '../export/preview-response';
import { ReportLang } from '../../core/constants/export-labels';
import {
  FieldInventoryPlan,
  FieldInventoryPlanPresentation,
} from '../../core/entities/field-inventory-plan.entity';
import { ExportColumn, ExportFormat, ExportMeta } from '../../core/entities/export.entity';
import { REPORT_CATALOG } from '../../core/constants/report-catalog';
import { AuthGuard } from '../../common/guards/auth.guard';
import { TenantGuard } from '../../common/guards/tenant.guard';
import { PermissionGuard } from '../../common/guards/permission.guard';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { CurrentUser, RequestUser } from '../../common/decorators/current-user.decorator';
import { assertUuid } from '../../common/utils/uuid';
import { contentDisposition } from '../export/content-disposition';

const FORMATS: ExportFormat[] = ['csv', 'xlsx', 'pdf'];

/**
 * Must not be called `Body`: TypeScript would then emit the imported `@Body`
 * decorator as the parameter metatype, and the global ValidationPipe (whitelist
 * + forbidNonWhitelisted) would reject every property in the request.
 */
type PlanBody = Record<string, unknown>;

@Throttle({ default: { limit: 20, ttl: 60_000 } })
@Controller('field-inventory-plans')
@UseGuards(AuthGuard, TenantGuard, PermissionGuard)
export class FieldInventoryPlanController {
  constructor(
    private readonly plans: FieldInventoryPlanService,
    private readonly exports: ExportService,
    private readonly reportMeta: ReportMetaService,
  ) {}

  @Get()
  @RequirePermission('inventory.view')
  list(@CurrentUser() user: RequestUser) {
    return this.plans.list(user.tenant_id);
  }

  /** Live per-location counters for the locations currently checked on screen. */
  @Post('counts')
  @RequirePermission('inventory.view')
  counts(@Body() body: PlanBody, @CurrentUser() user: RequestUser) {
    return this.plans.counts(user.tenant_id, body.location_ids, body.include_sub_locations);
  }

  /** Saved plans that already select these exact locations (duplicate warning). */
  @Post('location-conflicts')
  @RequirePermission('inventory.view')
  locationConflicts(@Body() body: PlanBody, @CurrentUser() user: RequestUser) {
    return this.plans.locationConflicts(user.tenant_id, body.location_ids, body.exclude_plan_id);
  }

  /** Location picker; declared before `:id` so the literal path wins. */
  @Get('locations')
  @RequirePermission('inventory.view')
  locations(@CurrentUser() user: RequestUser) {
    return this.plans.locationOptions(user.tenant_id);
  }

  /** Plans merged into one annual cycle (detail page of the cycle). */
  @Get('by-cycle/:cycleId')
  @RequirePermission('inventory.view')
  byCycle(@Param('cycleId') cycleId: string, @CurrentUser() user: RequestUser) {
    assertUuid(cycleId);
    return this.plans.listByCycle(user.tenant_id, cycleId);
  }

  /**
   * Approve the plan into the tenant/year inventory cycle and snapshot its
   * assets. Idempotent: approving an already-approved plan adds nothing.
   */
  @Post(':id/approve')
  @RequirePermission('inventory.create')
  approve(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    assertUuid(id);
    return this.plans.approve(user.tenant_id, user.sub, id);
  }

  @Post()
  @RequirePermission('inventory.create')
  create(@Body() body: PlanBody, @CurrentUser() user: RequestUser) {
    return this.plans.create(user.tenant_id, user.sub, {
      title: body.title,
      planned_date: body.planned_date,
      include_sub_locations: body.include_sub_locations,
      hidden_columns: body.hidden_columns,
      presentation: body.presentation,
      notes: body.notes,
      location_ids: body.location_ids,
    });
  }

  @Get(':id')
  @RequirePermission('inventory.view')
  getById(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    assertUuid(id);
    return this.plans.getById(user.tenant_id, id);
  }

  @Get(':id/summary')
  @RequirePermission('inventory.view')
  summary(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    assertUuid(id);
    return this.plans.summary(user.tenant_id, id);
  }

  /**
   * On-screen preview of the saved plan. Guarded by inventory.view (unlike the
   * generic exports preview) so a field viewer can see the sheet without an
   * asset-export permission; printing still requires export.inventory.
   */
  @Get(':id/preview')
  @RequirePermission('inventory.view')
  async preview(
    @Param('id') id: string,
    @Query('lang') langValue: string | undefined,
    @Query('orientation') orientationValue: string | undefined,
    @CurrentUser() user: RequestUser,
  ) {
    assertUuid(id);
    const lang: ReportLang = langValue === 'en' ? 'en' : 'ar';
    const summary = await this.plans.summary(user.tenant_id, id);
    const plan = summary.plan;
    // A per-request choice wins; otherwise the plan's saved orientation applies.
    // 'auto' keeps the tenant/report-designer setting, so it is never forced.
    const orientation = planOrientation(orientationValue) ?? savedPlanOrientation(plan);
    const filters: ReportFilterInput = {
      location_ids: (plan.locations ?? []).map((location) => location.location_id),
      include_sub_locations: plan.include_sub_locations,
      group_by: 'location',
      sort_by: 'location',
    };
    const columns = await this.columnsFor(user.tenant_id, plan);
    const meta = await this.reportMeta.build({
      tenantId: user.tenant_id,
      userName: user.username,
      resource: 'inventory-form',
      lang,
      columns,
      filters,
      orientation,
    });
    applyPlanPresentation(meta, plan);
    meta.title = `${plan.title} — ${plan.planned_date}`;
    const { rows, total } = await this.exports.preview({
      tenant_id: user.tenant_id,
      resource: 'inventory-form',
      options: {
        limit: summary.max_assets,
        includeHeaders: true,
        columns,
        filters: { ...filters },
        blankRowsByLocation: planBlankRowsByPath(plan),
        renumberByLocation: true,
      },
    }, PREVIEW_ROWS);
    return previewResponse({
      resource: 'inventory-form',
      lang,
      title: meta.title,
      organizationName: meta.organizationName,
      filtersText: [meta.filtersText, `${summary.counts.total_assets} ${lang === 'ar' ? 'أصل' : 'assets'}`]
        .filter(Boolean)
        .join('   |   '),
      orientation: meta.orientation,
      signatures: meta.signatures,
      signatureLabels: meta.signatureLabels,
      userName: meta.userName,
      generatedAt: meta.generatedAt,
      fontSize: meta.fontSize,
      rowHeight: meta.rowHeight,
      columnWidths: meta.columnWidths,
      rows,
      total,
      columns,
    });
  }

  @Patch(':id')
  @RequirePermission('inventory.create')
  update(@Param('id') id: string, @Body() body: PlanBody, @CurrentUser() user: RequestUser) {
    assertUuid(id);
    return this.plans.update(user.tenant_id, user.sub, id, {
      title: body.title,
      planned_date: body.planned_date,
      include_sub_locations: body.include_sub_locations,
      hidden_columns: body.hidden_columns,
      presentation: body.presentation,
      notes: body.notes,
      location_ids: body.location_ids,
    });
  }

  @Delete(':id')
  @RequirePermission('inventory.create')
  async remove(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    assertUuid(id);
    return this.plans.remove(user.tenant_id, user.sub, id);
  }

  /**
   * Print/download the plan as the existing inventory form, grouped by location.
   * The locations come from the saved plan, never from the query string, so a
   * printed plan always matches what was saved.
   */
  @Get(':id/export')
  @RequirePermission('export.inventory')
  async export(
    @Param('id') id: string,
    @Query('format') formatValue: string | undefined,
    @Query('lang') langValue: string | undefined,
    @Query('orientation') orientationValue: string | undefined,
    @CurrentUser() user: RequestUser,
    @Res() res: Response,
  ): Promise<void> {
    assertUuid(id);
    const format: ExportFormat = (formatValue as ExportFormat | undefined) ?? 'pdf';
    if (!FORMATS.includes(format)) throw new BadRequestException('UNSUPPORTED_EXPORT_FORMAT');
    const lang = langValue === 'en' ? 'en' : 'ar';

    const summary = await this.plans.forExport(user.tenant_id, id);
    const plan = summary.plan;
    const orientation = planOrientation(orientationValue) ?? savedPlanOrientation(plan);
    const filters: ReportFilterInput = {
      location_ids: (plan.locations ?? []).map((location) => location.location_id),
      include_sub_locations: plan.include_sub_locations,
      group_by: 'location',
      sort_by: 'location',
    };
    const columns = await this.columnsFor(user.tenant_id, plan);
    const meta = await this.reportMeta.build({
      tenantId: user.tenant_id,
      userName: user.username,
      resource: 'inventory-form',
      lang,
      columns,
      filters,
      orientation,
    });
    applyPlanPresentation(meta, plan);
    // The plan's own title and day are the document title; the form stays unchanged.
    meta.title = `${plan.title} — ${plan.planned_date}`;
    meta.filtersText = [meta.filtersText, `${summary.counts.total_assets} ${lang === 'ar' ? 'أصل' : 'assets'}`]
      .filter(Boolean)
      .join('   |   ');

    const result = await this.exports.generate({
      tenant_id: user.tenant_id,
      userId: user.sub,
      resource: 'inventory-form',
      format,
      options: {
        limit: summary.max_assets,
        includeHeaders: true,
        meta,
        columns,
        filters: { ...filters },
        blankRowsByLocation: planBlankRowsByPath(plan),
        renumberByLocation: true,
      },
    });
    await this.plans.recordExported(user.tenant_id, user.sub, id, format);
    res.setHeader('Content-Type', result.mimeType);
    res.setHeader('Content-Disposition', contentDisposition(result.filename, meta.title));
    result.stream.pipe(res);
  }

  /**
   * Visible columns in print order. A saved Phase 3 presentation wins; legacy
   * plans keep the hidden-column rule, and no rule at all uses the designer defaults.
   */
  private async columnsFor(tenantId: string, plan: FieldInventoryPlan): Promise<ExportColumn[] | undefined> {
    const presentation = plan.presentation;
    if (presentation?.columns?.length) {
      return planPresentationColumns(presentation);
    }
    if (!plan.hidden_columns || plan.hidden_columns.length === 0) {
      return this.reportMeta.defaultColumns(tenantId, 'inventory-form');
    }
    return planColumnSelection(plan.hidden_columns);
  }
}

/**
 * Per-request page orientation for a printed plan. Unknown values are rejected
 * instead of silently falling back, so a mistyped query string never prints the
 * wrong layout. `undefined` keeps the tenant/report-designer setting.
 */
export type PlanOrientation = 'auto' | 'portrait' | 'landscape';

export function planOrientation(value: string | undefined): PlanOrientation | undefined {
  if (!value) return undefined;
  if (value !== 'auto' && value !== 'portrait' && value !== 'landscape') {
    throw new BadRequestException('INVALID_EXPORT_ORIENTATION');
  }
  return value;
}

/**
 * The plan's visible columns in catalog order. Exported so the column rule is
 * covered by tests without booting HTTP.
 */
export function planColumnSelection(hidden: string[]): ExportColumn[] {
  const hiddenSet = new Set(hidden);
  return (REPORT_CATALOG['inventory-form']?.columns ?? [])
    .filter((key) => !hiddenSet.has(key))
    .map((key, order) => ({ key, order }));
}

/** Phase 3: the saved column order and visibility, unknown keys ignored. */
export function planPresentationColumns(presentation: FieldInventoryPlanPresentation): ExportColumn[] {
  const allowed = new Set(REPORT_CATALOG['inventory-form']?.columns ?? []);
  return presentation.columns
    .filter((column) => column.visible && allowed.has(column.key))
    .map((column, order) => ({ key: column.key, order }));
}

/**
 * Saved orientation applies only when the plan names one; 'auto' means "follow
 * the tenant/report-designer setting" and is therefore not forced.
 */
export function savedPlanOrientation(plan: FieldInventoryPlan): PlanOrientation | undefined {
  const orientation = plan.presentation?.orientation;
  return orientation === 'portrait' || orientation === 'landscape' ? orientation : undefined;
}

/** Points per printed row; the normal height matches the existing inventory form. */
export const PLAN_ROW_HEIGHT_POINTS = { compact: 22, normal: 26, tall: 34 } as const;

/** Apply the plan's layout to the export context before the PDF/Excel generator runs. */
export function applyPlanPresentation(meta: ExportMeta, plan: FieldInventoryPlan): void {
  const presentation = plan.presentation;
  if (!presentation) return;
  meta.rowHeight = presentation.row_height_points > 0
    ? presentation.row_height_points
    : PLAN_ROW_HEIGHT_POINTS[presentation.row_height] ?? PLAN_ROW_HEIGHT_POINTS.normal;
  if (presentation.rows_per_page > 0) meta.rowsPerPage = presentation.rows_per_page;
  meta.showTotals = presentation.show_totals;
  if (presentation.font_size > 0) meta.fontSize = presentation.font_size;
  if (presentation.column_widths && Object.keys(presentation.column_widths).length > 0) {
    meta.columnWidths = { ...presentation.column_widths };
  }
}

/**
 * Blank lines saved per selected location, keyed by the location's full path so
 * the export pipeline can find the boundary between location groups.
 */
export function planBlankRowsByPath(plan: FieldInventoryPlan): Record<string, number> {
  const out: Record<string, number> = {};
  const counts = plan.presentation?.blank_rows ?? {};
  for (const location of plan.locations ?? []) {
    const count = counts[location.location_id];
    if (typeof count === 'number' && count > 0) out[location.full_path] = count;
  }
  return out;
}
