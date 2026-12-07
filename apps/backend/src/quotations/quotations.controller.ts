import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  UseGuards,
  Req,
} from '@nestjs/common';
import { QuotationsService } from './quotations.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { Permissions } from '../auth/decorators/permissions.decorator';

@Controller('quotations')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class QuotationsController {
  constructor(private readonly quotationsService: QuotationsService) { }

  @Get()
  @Permissions('VIEW_QUOTATIONS', 'MANAGE_QUOTATIONS')
  findAll(@Req() req: any) {
    return this.quotationsService.findAll(req.user);
  }

  @Post()
  @Permissions('MANAGE_QUOTATIONS')
  create(@Body() data: any) {
    return this.quotationsService.create(data);
  }

  @Post('lead/:leadId')
  @Permissions('MANAGE_QUOTATIONS')
  quickQuote(@Param('leadId') leadId: string) {
    return this.quotationsService.quickQuote(leadId);
  }

  @Get(':id')
  @Permissions('VIEW_QUOTATIONS', 'MANAGE_QUOTATIONS')
  findOne(@Param('id') id: string) {
    return this.quotationsService.findOne(id);
  }

  @Patch(':id/status')
  @Permissions('MANAGE_QUOTATIONS')
  updateStatus(@Param('id') id: string, @Body('status') status: string) {
    return this.quotationsService.updateStatus(id, status);
  }

  @Patch(':id')
  @Permissions('MANAGE_QUOTATIONS')
  update(@Param('id') id: string, @Body() data: any) {
    return this.quotationsService.update(id, data);
  }

  @Post(':id/convert')
  @Permissions('MANAGE_QUOTATIONS')
  convert(@Param('id') id: string) {
    return this.quotationsService.convertToProjectAndInvoice(id);
  }

  @Post(':id/send-proposal')
  @Permissions('MANAGE_QUOTATIONS')
  sendProposal(@Param('id') id: string, @Body('email') email?: string) {
    return this.quotationsService.sendQuotationProposal(id, email);
  }

  @Delete(':id')
  @Permissions('MANAGE_QUOTATIONS')
  remove(@Param('id') id: string) {
    return this.quotationsService.remove(id);
  }
}
