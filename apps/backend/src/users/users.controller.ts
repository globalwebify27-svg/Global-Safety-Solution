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
    const permissions = await this.usersService.getCustomPermissions(id);
    return { permissions };
  }

  @Post(':id/custom-permissions')
  @Permissions('MANAGE_STAFF', 'MANAGE_ROLES', 'UPDATE_USER')
  async updateUserCustomPermissions(
    @Param('id') id: string,
    @Body() body: { permissions: string[] },
  ) {
    const permissions = await this.usersService.setCustomPermissions(
      id,
      body?.permissions || [],
    );
    return { success: true, permissions };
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
