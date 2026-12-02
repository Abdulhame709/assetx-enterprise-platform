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
import { FieldInventoryPlan } from '../../core/entities/field-inventory-plan.entity';
import { ExportColumn, ExportFormat } from '../../core/entities/export.entity';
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

  /** Location picker; declared before `:id` so the literal path wins. */
  @Get('locations')
  @RequirePermission('inventory.view')
  locations(@CurrentUser() user: RequestUser) {
    return this.plans.locationOptions(user.tenant_id);
  }

  @Post()
  @RequirePermission('inventory.create')
  create(@Body() body: PlanBody, @CurrentUser() user: RequestUser) {
    return this.plans.create(user.tenant_id, user.sub, {
      title: body.title,
      planned_date: body.planned_date,
      include_sub_locations: body.include_sub_locations,
      hidden_columns: body.hidden_columns,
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
    const orientation = planOrientation(orientationValue);
    const summary = await this.plans.summary(user.tenant_id, id);
    const plan = summary.plan;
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
    meta.title = `${plan.title} — ${plan.planned_date}`;
    const { rows, total } = await this.exports.preview({
      tenant_id: user.tenant_id,
      resource: 'inventory-form',
      options: { limit: summary.max_assets, includeHeaders: true, columns, filters: { ...filters } },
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
      userName: meta.userName,
      generatedAt: meta.generatedAt,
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
    const orientation = planOrientation(orientationValue);

    const summary = await this.plans.forExport(user.tenant_id, id);
    const plan = summary.plan;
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
      },
    });
    await this.plans.recordExported(user.tenant_id, user.sub, id, format);
    res.setHeader('Content-Type', result.mimeType);
    res.setHeader('Content-Disposition', contentDisposition(result.filename, meta.title));
    result.stream.pipe(res);
  }

  /** Hidden columns are removed from the form catalog; none hidden = the designer's defaults. */
  private async columnsFor(tenantId: string, plan: FieldInventoryPlan): Promise<ExportColumn[] | undefined> {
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
