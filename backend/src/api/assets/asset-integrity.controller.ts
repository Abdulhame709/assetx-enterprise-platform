/**
 * AssetIntegrityController — read-only report of deactivated and
 * incomplete assets. Guards mirror the asset read permission.
 */
import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../../common/guards/auth.guard';
import { TenantGuard } from '../../common/guards/tenant.guard';
import { PermissionGuard } from '../../common/guards/permission.guard';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { CurrentUser, RequestUser } from '../../common/decorators/current-user.decorator';
import { AssetIntegrityService, MissingField } from '../../application/asset-integrity.service';

const FIELDS: MissingField[] = ['purchase_price', 'purchase_date', 'serial_number', 'barcode'];

@Controller('asset-integrity')
@UseGuards(AuthGuard, TenantGuard, PermissionGuard)
export class AssetIntegrityController {
  constructor(private readonly integrity: AssetIntegrityService) {}

  @Get('report')
  @RequirePermission('asset.view')
  report(
    @Query('inactive_page') inactivePage: string | undefined,
    @Query('missing_page') missingPage: string | undefined,
    @Query('limit') limit: string | undefined,
    @Query('field') field: string | undefined,
    @CurrentUser() user: RequestUser,
  ) {
    const selected = FIELDS.includes(field as MissingField) ? (field as MissingField) : null;
    return this.integrity.report(user.tenant_id, {
      inactivePage: Number(inactivePage) || 1,
      missingPage: Number(missingPage) || 1,
      limit: Number(limit) || 50,
      field: selected,
    });
  }
}
