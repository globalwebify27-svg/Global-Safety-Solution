import {
  Controller,
  Get,
  Post,
  Patch,
  Body,
  Param,
  UseGuards,
  Req,
} from '@nestjs/common';
import { LeadsService } from './leads.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { Permissions } from '../auth/decorators/permissions.decorator';

@Controller('leads')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class LeadsController {
  constructor(private readonly leadsService: LeadsService) { }

  @Get()
  @Permissions('VIEW_LEADS', 'MANAGE_LEADS')
  findAll() {
    return this.leadsService.findAll();
  }

  @Post()
  @Permissions('MANAGE_LEADS')
  create(@Body() data: any, @Req() req: any) {
    return this.leadsService.create(data, req.user);
  }

  @Get(':id')
  @Permissions('VIEW_LEADS', 'MANAGE_LEADS')
  findOne(@Param('id') id: string) {
    return this.leadsService.findOne(id);
  }

  @Patch(':id')
  @Permissions('MANAGE_LEADS')
  update(@Param('id') id: string, @Body() data: any) {
    return this.leadsService.update(id, data);
  }

  @Post(':id/convert')
  @Permissions('MANAGE_LEADS')
  convertToClient(@Param('id') id: string) {
    return this.leadsService.convertToClient(id);
  }

  @Post(':id/email')
  @Permissions('MANAGE_LEADS')
  sendEmail(
    @Param('id') id: string,
    @Body('subject') subject: string,
    @Body('message') message: string,
  ) {
    return this.leadsService.sendEmail(id, subject, message);
  }

  @Post(':id/activities')
  @Permissions('MANAGE_LEADS')
  createActivity(@Param('id') id: string, @Body() data: any) {
    // Basic implementation since we might have lost the service method, assuming service exists or Prisma direct
    return this.leadsService.update(id, { 
      activities: { create: { ...data } } 
    });
  }

  @Post(':id/transactions')
  @Permissions('MANAGE_LEADS')
  createTransaction(@Param('id') id: string, @Body() data: any) {
    return this.leadsService.addTransaction(id, data, "system");
  }

  @Get('metrics/pipeline')
  @Permissions('VIEW_LEADS', 'MANAGE_LEADS')
  getMetrics() {
    return this.leadsService.getPipelineMetrics();
  }
}
