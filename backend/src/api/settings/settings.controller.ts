/**
 * SettingsController — organization settings (name, logo, report defaults).
 *   GET    /settings            settings.view
 *   PATCH  /settings            settings.update
 *   PUT    /settings/logo       settings.update   { data_uri: "data:image/png;base64,..." }
 *   DELETE /settings/logo       settings.update
 *   GET    /settings/branding   any signed-in user (name + logo shown in the app shell)
 *   GET    /settings/report-designer   settings.view
 *   PUT    /settings/report-designer   settings.update
 */
import { Body, Controller, Delete, Get, Patch, Post, Put, UseGuards } from '@nestjs/common';
import {
  SettingsService,
  OrganizationSettingsPatch,
  ReportDesignerPatch,
} from '../../application/settings.service';
import { BackupSettingsPatch, BackupTarget } from '../../application/backup-settings';
import { DomainError } from '../../common/http/domain-error';
import { AuthGuard } from '../../common/guards/auth.guard';
import { TenantGuard } from '../../common/guards/tenant.guard';
import { PermissionGuard } from '../../common/guards/permission.guard';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { CurrentUser, RequestUser } from '../../common/decorators/current-user.decorator';

@Controller('settings')
@UseGuards(AuthGuard, TenantGuard, PermissionGuard)
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Get('branding')
  async branding(@CurrentUser() user: RequestUser) {
    const { organization_name, logo } = await this.settings.get(user.tenant_id);
    return { organization_name, logo };
  }

  @Get()
  @RequirePermission('settings.view')
  get(@CurrentUser() user: RequestUser) {
    return this.settings.get(user.tenant_id);
  }

  @Patch()
  @RequirePermission('settings.update')
  update(@Body() body: OrganizationSettingsPatch, @CurrentUser() user: RequestUser) {
    return this.settings.update(user.tenant_id, {
      organization_name: body?.organization_name,
      report_signatures: body?.report_signatures,
      report_orientation: body?.report_orientation,
    });
  }

  @Get('report-designer')
  @RequirePermission('settings.view')
  getDesigner(@CurrentUser() user: RequestUser) {
    return this.settings.getDesignerView(user.tenant_id);
  }

  /** Signature strip labels per report (a report without saved labels uses the defaults). */
  @Get('report-signatures')
  @RequirePermission('settings.view')
  getSignatureLabels(@CurrentUser() user: RequestUser) {
    return this.settings.getSignatureLabels(user.tenant_id);
  }

  @Put('report-signatures')
  @RequirePermission('settings.update')
  updateSignatureLabels(@Body() body: { labels?: unknown }, @CurrentUser() user: RequestUser) {
    return this.settings.updateSignatureLabels(user.tenant_id, body?.labels);
  }

  @Put('report-designer')
  @RequirePermission('settings.update')
  updateDesigner(@Body() body: ReportDesignerPatch, @CurrentUser() user: RequestUser) {
    return this.settings.updateDesigner(user.tenant_id, {
      rows_per_page: body?.rows_per_page,
      show_totals: body?.show_totals,
      row_numbers: body?.row_numbers,
      columns: body?.columns,
      widths: body?.widths,
      row_heights: body?.row_heights,
      font_sizes: body?.font_sizes,
    });
  }

  @Get('backup')
  @RequirePermission('settings.view')
  getBackup(@CurrentUser() user: RequestUser) {
    return this.settings.getBackup(user.tenant_id);
  }

  @Put('backup')
  @RequirePermission('settings.update')
  updateBackup(@Body() body: BackupSettingsPatch, @CurrentUser() user: RequestUser) {
    return this.settings.updateBackup(user.tenant_id, {
      local_enabled: body?.local_enabled,
      local_folder: body?.local_folder,
      local_keep: body?.local_keep,
      local_schedule: body?.local_schedule,
      cloud_enabled: body?.cloud_enabled,
      cloud_folder: body?.cloud_folder,
      cloud_keep: body?.cloud_keep,
    });
  }

  /** Manual backup; only the self-hosted backend has pg_dump and a folder to write. */
  @Post('backup/run')
  @RequirePermission('settings.update')
  runBackup(@Body() body: { target?: unknown }, @CurrentUser() user: RequestUser) {
    const target: BackupTarget | null = body?.target === 'local' ? 'local' : body?.target === 'cloud' ? 'cloud' : null;
    if (!target) throw new DomainError('BACKUP_TARGET_INVALID', { values: 'local|cloud' });
    return this.settings.runBackup(user.tenant_id, target);
  }

  @Put('logo')
  @RequirePermission('settings.update')
  setLogo(@Body() body: { data_uri?: unknown }, @CurrentUser() user: RequestUser) {
    return this.settings.setLogo(user.tenant_id, body?.data_uri);
  }

  @Delete('logo')
  @RequirePermission('settings.update')
  clearLogo(@CurrentUser() user: RequestUser) {
    return this.settings.clearLogo(user.tenant_id);
  }
}
