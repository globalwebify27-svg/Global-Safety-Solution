import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
  Req,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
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

  @Get(':id/pdf')
  @Permissions('VIEW_QUOTATIONS', 'MANAGE_QUOTATIONS')
  async downloadPdf(
    @Param('id') id: string,
    @Query('view') view: string,
    @Req() req: any,
    @Res() res: Response,
  ) {
    try {
      const { buffer, filename } = await this.quotationsService.getQuotationPdfForUser(
        id,
        req.user,
      );
      const safeFilename = filename.replace(/["\\\r\n]/g, '_');
      res.set({
        'Content-Type': 'application/pdf',
        'Content-Disposition':
          view === 'true'
            ? `inline; filename="${safeFilename}"`
            : `attachment; filename="${safeFilename}"`,
        'Content-Length': buffer.length,
        'Cache-Control': 'no-store',
      });
      res.send(buffer);
    } catch (err: any) {
      console.error('[Quotation PDF Error] quotations/:id/pdf failed:', err?.stack || err?.message || err);
      const status = typeof err?.getStatus === 'function' ? err.getStatus() : err?.status || 500;
      const message = err?.message || 'Failed to generate quotation PDF';
      res.status(status).json({ statusCode: status, message });
    }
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

  @Post(':id/revise')
  @Permissions('MANAGE_QUOTATIONS')
  revise(@Param('id') id: string, @Body() data: any) {
    return this.quotationsService.reviseQuotation(id, data);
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
