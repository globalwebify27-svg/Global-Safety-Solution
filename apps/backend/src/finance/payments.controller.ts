import { Controller, Get, Post, Body, Param, UseGuards } from '@nestjs/common';
import { PaymentsService } from './payments.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { Permissions } from '../auth/decorators/permissions.decorator';

@Controller('payments')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class PaymentsController {
  constructor(private readonly paymentsService: PaymentsService) {}

  @Get()
  @Permissions('VIEW_INVOICES', 'MANAGE_INVOICES', 'MANAGE_PAYMENTS')
  findAll() {
    return this.paymentsService.findAll();
  }

  @Post()
  @Permissions('MANAGE_PAYMENTS', 'MANAGE_INVOICES')
  create(@Body() data: any) {
    return this.paymentsService.create(data);
  }

  @Get('invoice/:invoiceId')
  @Permissions('VIEW_INVOICES', 'MANAGE_INVOICES', 'MANAGE_PAYMENTS')
  findByInvoice(@Param('invoiceId') invoiceId: string) {
    return this.paymentsService.findByInvoice(invoiceId);
  }

  @Post(':id/send-receipt')
  @Permissions('MANAGE_PAYMENTS', 'MANAGE_INVOICES')
  sendReceipt(@Param('id') id: string, @Body('email') email?: string) {
    return this.paymentsService.sendPaymentReceipt(id, email);
  }
}
