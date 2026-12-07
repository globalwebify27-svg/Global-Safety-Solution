import {
  Controller,
  Get,
  Post,
  Patch,
  Param,
  Body,
  Req,
  UseGuards,
} from '@nestjs/common';
import { UsersService } from './users.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { Permissions } from '../auth/decorators/permissions.decorator';

@Controller('users')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get('me/permissions')
  async getMyPermissions(@Req() req: any) {
    const userId = req.user?.userId || req.user?.id || req.user?.sub;
    return this.usersService.getAllUserPermissions(userId);
  }

  @Get()
  @Permissions('READ_USER')
  findAll() {
    return this.usersService.findAll();
  }

  @Get(':id/custom-permissions')
  @Permissions('MANAGE_STAFF', 'MANAGE_ROLES', 'UPDATE_USER')
  async getUserCustomPermissions(@Param('id') id: string) {
    const state = await this.usersService.getAllUserPermissions(id);
    return {
      permissions: state.customPermissions,
      allowPermissions: state.customPermissions,
      denyPermissions: state.deniedPermissions,
      rolePermissions: state.rolePermissions,
      effectivePermissions: state.allPermissions,
      roleNames: state.roleNames,
    };
  }

  @Post(':id/custom-permissions')
  @Permissions('MANAGE_STAFF', 'MANAGE_ROLES', 'UPDATE_USER')
  async updateUserCustomPermissions(
    @Param('id') id: string,
    @Body() body: { permissions?: string[]; allowPermissions?: string[]; denyPermissions?: string[] },
  ) {
    const allow = Array.isArray(body?.allowPermissions)
      ? body.allowPermissions
      : (Array.isArray(body?.permissions) ? body.permissions : []);
    const deny = Array.isArray(body?.denyPermissions) ? body.denyPermissions : [];

    const result = await this.usersService.setPermissionOverrides(id, allow, deny);
    return {
      success: true,
      permissions: result.allowPermissions,
      allowPermissions: result.allowPermissions,
      denyPermissions: result.denyPermissions,
      rolePermissions: result.rolePermissions,
      effectivePermissions: result.effectivePermissions,
      roleNames: result.roleNames,
    };
  }

  @Patch(':id')
  @Permissions('UPDATE_USER')
  updateProfile(@Param('id') id: string, @Body() data: any) {
    return this.usersService.updateProfile(id, data);
  }

  @Post()
  @Permissions('CREATE_USER')
  create(@Body() data: any) {
    return this.usersService.create(data);
  }

  @Get(':id/profile')
  @Permissions('READ_USER')
  getProfile(@Param('id') id: string) {
    return this.usersService.getEmployeeProfile(id);
  }
}
