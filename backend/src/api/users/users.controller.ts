/**
 * UsersController — current-user APIs (authenticated, tenant-scoped).
 * GET /users/me · PATCH /users/profile
 * Reference: API Spec (DOC-10) §13 (admin/users) + user profile
 */
import { Body, Controller, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ChangePasswordRequestDto, CreateUserRequestDto, SetUserPasswordRequestDto } from '../dto/auth.dto';
import { AuthGuard } from '../../common/guards/auth.guard';
import { TenantGuard } from '../../common/guards/tenant.guard';
import { PermissionGuard } from '../../common/guards/permission.guard';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { assertUuid } from '../../common/utils/uuid';
import { CurrentUser, RequestUser } from '../../common/decorators/current-user.decorator';
import { UsersService } from '../../application/users.service';

@Controller('users')
@UseGuards(AuthGuard, TenantGuard, PermissionGuard)
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get('me')
  async me(@CurrentUser() user: RequestUser) {
    const profile = await this.users.me(user.sub);
    if (!profile) throw new Error('USER_NOT_FOUND');
    return profile;
  }

  @Get('admin/users')
  @RequirePermission('admin.user')
  listTenantUsers(@CurrentUser() user: RequestUser) {
    return this.users.listTenantUsers(user.tenant_id);
  }

  @Get('admin/roles')
  @RequirePermission('admin.role')
  listTenantRoles(@CurrentUser() user: RequestUser) {
    return this.users.listTenantRoles(user.tenant_id);
  }

  @Get('admin/permissions')
  @RequirePermission('admin.role')
  listTenantPermissions(@CurrentUser() user: RequestUser) {
    return this.users.listTenantPermissionMatrix(user.tenant_id);
  }

  @Post('admin/users')
  @RequirePermission('admin.user')
  createTenantUser(@CurrentUser() user: RequestUser, @Body() dto: CreateUserRequestDto) {
    // Assigning roles is a separate privilege (same rule as PATCH admin/users/:id/roles).
    if (dto.role_ids?.length && !user.permissions.includes('admin.role')) {
      throw new Error('FORBIDDEN');
    }
    return this.users.createTenantUser(user.tenant_id, {
      username: dto.username,
      email: dto.email,
      password: dto.password,
      roleIds: dto.role_ids,
      full_name: dto.full_name,
      department: dto.department,
      phone: dto.phone,
    });
  }

  @Patch('admin/users/:id/status')
  @RequirePermission('admin.user')
  async updateTenantUserStatus(
    @Param('id') id: string,
    @CurrentUser() user: RequestUser,
    @Body() dto: { is_active?: boolean },
  ) {
    assertUuid(id);
    if (typeof dto.is_active !== 'boolean') throw new Error('INVALID_USER_STATUS');
    if (id === user.sub && !dto.is_active) throw new Error('SELF_DEACTIVATION_NOT_ALLOWED');
    const updated = await this.users.updateTenantUserStatus(id, user.tenant_id, dto.is_active);
    if (!updated) throw new Error('USER_NOT_FOUND');
    return updated;
  }

  @Patch('admin/users/:id/password')
  @RequirePermission('admin.user')
  async setTenantUserPassword(
    @Param('id') id: string,
    @CurrentUser() user: RequestUser,
    @Body() dto: SetUserPasswordRequestDto,
  ) {
    assertUuid(id);
    await this.users.setTenantUserPassword(id, user.tenant_id, dto.new_password);
    return { message: 'password_reset' };
  }

  @Patch('admin/roles/:id/permissions')
  @RequirePermission('admin.role')
  async replaceTenantRolePermissions(
    @Param('id') id: string,
    @CurrentUser() user: RequestUser,
    @Body() dto: { permissions?: string[] },
  ) {
    assertUuid(id);
    if (!Array.isArray(dto.permissions) || dto.permissions.some((key) => typeof key !== 'string' || !key.trim())) {
      throw new Error('INVALID_PERMISSION_KEYS');
    }
    const keys = [...new Set(dto.permissions.map((key) => key.trim()))];
    if (keys.length > 500) throw new Error('INVALID_PERMISSION_KEYS');
    return this.users.replaceTenantRolePermissions(id, user.tenant_id, keys);
  }

  @Patch('admin/users/:id/roles')
  @RequirePermission('admin.role')
  async replaceTenantUserRoles(
    @Param('id') id: string,
    @CurrentUser() user: RequestUser,
    @Body() dto: { role_ids?: string[] },
  ) {
    assertUuid(id);
    if (id === user.sub) throw new Error('SELF_ROLE_CHANGE_NOT_ALLOWED');
    if (!Array.isArray(dto.role_ids) || dto.role_ids.some((roleId) => typeof roleId !== 'string')) {
      throw new Error('INVALID_ROLE_IDS');
    }
    dto.role_ids.forEach(assertUuid);
    const users = await this.users.replaceTenantUserRoles(id, user.tenant_id, [...new Set(dto.role_ids)]);
    if (!users) throw new Error('USER_NOT_FOUND');
    return users;
  }

  @Patch('admin/users/:id/permissions')
  @RequirePermission('admin.role')
  async replaceTenantUserPermissions(
    @Param('id') id: string,
    @CurrentUser() user: RequestUser,
    @Body() dto: { permissions?: string[] },
  ) {
    assertUuid(id);
    if (id === user.sub) throw new Error('SELF_PERMISSION_CHANGE_NOT_ALLOWED');
    if (!Array.isArray(dto.permissions) || dto.permissions.some((key) => typeof key !== 'string' || !key.trim())) {
      throw new Error('INVALID_PERMISSION_KEYS');
    }
    const keys = [...new Set(dto.permissions.map((key) => key.trim()))];
    if (keys.length > 200) throw new Error('INVALID_PERMISSION_KEYS');
    const users = await this.users.replaceTenantUserExtraPermissions(id, user.tenant_id, keys);
    if (!users) throw new Error('USER_NOT_FOUND');
    return users;
  }

  @Patch('profile')
  async updateProfile(@CurrentUser() user: RequestUser, @Body() dto: { email?: string }) {
    const updated = await this.users.updateProfile(user.sub, { email: dto.email });
    if (!updated) throw new Error('USER_NOT_FOUND');
    return updated;
  }

  @Patch('password')
  async changeOwnPassword(@CurrentUser() user: RequestUser, @Body() dto: ChangePasswordRequestDto) {
    await this.users.changeOwnPassword(
      user.sub,
      user.tenant_id,
      dto.current_password,
      dto.new_password,
      user.session_id,
    );
    return { message: 'password_changed' };
  }
}
