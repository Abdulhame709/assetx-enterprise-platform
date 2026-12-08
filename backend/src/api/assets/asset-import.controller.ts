import { Body, Controller, ForbiddenException, Get, Post, Res, UploadedFile, UseGuards, UseInterceptors, BadRequestException } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { AuthGuard } from '../../common/guards/auth.guard';
import { TenantGuard } from '../../common/guards/tenant.guard';
import { PermissionGuard } from '../../common/guards/permission.guard';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { CurrentUser, RequestUser } from '../../common/decorators/current-user.decorator';
import { AssetImportService, ImportUploadFile } from '../../application/asset-import.service';

const ALLOWED_MIME_TYPES = [
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
];

function validateMimeType(file: ImportUploadFile | undefined): void {
  if (!file?.mimetype || !ALLOWED_MIME_TYPES.includes(file.mimetype)) {
    throw new BadRequestException('IMPORT_FILE_INVALID_MIME');
  }
}

@Controller('assets/import')
@UseGuards(AuthGuard, TenantGuard, PermissionGuard)
export class AssetImportController {
  constructor(private readonly importer: AssetImportService) {}

  @Get('template')
  @RequirePermission('asset.create')
  async template(@Res() response: Response) {
    const file = await this.importer.createTemplate();
    response.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    response.setHeader('Content-Disposition', 'attachment; filename="assetx-assets-import-template.xlsx"');
    response.send(file);
  }

  @Post('preview')
  @RequirePermission('asset.create')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 2 * 1024 * 1024 } }))
  preview(
    @UploadedFile() file: ImportUploadFile | undefined,
    @Body() body: { mode?: string },
    @CurrentUser() user: RequestUser,
  ) {
    validateMimeType(file);
    return this.importer.preview(file as ImportUploadFile, user.tenant_id, body?.mode === 'update' ? 'update' : 'create');
  }

  @Post('execute')
  @RequirePermission('asset.create')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 2 * 1024 * 1024 } }))
  execute(
    @UploadedFile() file: ImportUploadFile | undefined,
    @Body() body: { mode?: string },
    @CurrentUser() user: RequestUser,
  ) {
    validateMimeType(file);
    const mode = body?.mode === 'update' ? 'update' : 'create';
    // The route is guarded by asset.create; overwriting existing rows additionally needs asset.update.
    if (mode === 'update' && !user.permissions.includes('asset.update')) throw new ForbiddenException('PERMISSION_DENIED');
    return this.importer.importSelected(file as ImportUploadFile, user.tenant_id, mode, user.sub);
  }
}
