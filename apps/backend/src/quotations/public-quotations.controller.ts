import {
  Controller,
  Get,
  Post,
  Param,
  Query,
  Body,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { QuotationsService } from './quotations.service';

@Controller('public/quotations')
export class PublicQuotationsController {
  constructor(private readonly quotationsService: QuotationsService) {}

  @Get(':id')
  getProposal(
    @Param('id') id: string,
    @Query('token') token?: string,
  ) {
    return this.quotationsService.getPublicProposalByToken(id, token);
  }

  @Get(':id/pdf')
  async downloadProposalPdf(
    @Param('id') id: string,
    @Query('token') token: string,
    @Query('view') view: string,
    @Res() res: Response,
  ) {
    try {
      this.quotationsService.verifyProposalToken(id, token);
      const { buffer, filename } = await this.quotationsService.getOrCreateQuotationPdf(id);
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
      const status = typeof err?.getStatus === 'function' ? err.getStatus() : err?.status || 500;
      const message = err?.message || 'Unable to access quotation PDF';
      res.status(status).json({ statusCode: status, message });
    }
  }

  @Post(':id/accept')
  acceptProposal(
    @Param('id') id: string,
    @Body() body?: { token?: string; accepted_by?: string },
    @Query('token') queryToken?: string,
  ) {
    const token = body?.token || queryToken;
    return this.quotationsService.acceptProposalWithToken(
      id,
      token,
      body?.accepted_by,
    );
  }
}
