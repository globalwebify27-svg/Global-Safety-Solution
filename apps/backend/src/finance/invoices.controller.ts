import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  Delete,
  UseGuards,
} from '@nestjs/common';
import { InvoicesService } from './invoices.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { Permissions } from '../auth/decorators/permissions.decorator';

@Controller('invoices')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class InvoicesController {
  constructor(private readonly invoicesService: InvoicesService) {}

  @Get()
  @Permissions('VIEW_INVOICES', 'MANAGE_INVOICES')
  findAll() {
    return this.invoicesService.findAll();
  }

  @Get(':id')
  @Permissions('VIEW_INVOICES', 'MANAGE_INVOICES')
  findOne(@Param('id') id: string) {
    return this.invoicesService.findOne(id);
  }

  @Post()
  @Permissions('MANAGE_INVOICES')
  create(@Body() data: any) {
    return this.invoicesService.create(data);
  }

  @Patch(':id')
  @Permissions('MANAGE_INVOICES')
  update(@Param('id') id: string, @Body() data: any) {
    return this.invoicesService.update(id, data);
  }

  @Patch(':id/status')
  @Permissions('MANAGE_INVOICES')
  updateStatus(@Param('id') id: string, @Body('status') status: string) {
    return this.invoicesService.updateStatus(id, status);
  }

  @Post(':id/send-email')
  @Permissions('MANAGE_INVOICES')
  sendInvoiceEmail(@Param('id') id: string, @Body('email') email?: string) {
    return this.invoicesService.sendInvoiceEmail(id, email);
  }

  @Post(':id/send-reminder')
  @Permissions('MANAGE_INVOICES')
  sendPaymentReminder(@Param('id') id: string, @Body('email') email?: string) {
    return this.invoicesService.sendPaymentReminder(id, email);
  }

  @Delete(':id')
  @Permissions('MANAGE_INVOICES')
  remove(@Param('id') id: string) {
    return this.invoicesService.remove(id);
  }
}
