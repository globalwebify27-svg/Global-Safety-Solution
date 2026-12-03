import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  Delete,
  UseGuards,
  Res,
  Query,
} from '@nestjs/common';
import { CertificatesService } from './certificates.service';
import {
  CreateCertificateDto,
  UpdateCertificateDto,
} from './dto/create-certificate.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { Permissions } from '../auth/decorators/permissions.decorator';

@Controller('certificates')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class CertificatesController {
  constructor(private readonly certificatesService: CertificatesService) {}

  @Post()
  @Permissions('MANAGE_INSPECTIONS', 'CREATE_DOCUMENT')
  create(@Body() createCertificateDto: CreateCertificateDto) {
    return this.certificatesService.create(createCertificateDto);
  }

  @Get()
  @Permissions('READ_DOCUMENT', 'VIEW_INSPECTIONS', 'MANAGE_INSPECTIONS')
  findAll() {
    return this.certificatesService.findAll();
  }

  @Get('item/:itemId')
  @Permissions('READ_DOCUMENT', 'VIEW_INSPECTIONS', 'MANAGE_INSPECTIONS')
  async findByItem(@Param('itemId') itemId: string) {
    const cert = await this.certificatesService.findByItem(itemId);
    if (!cert) {
      return { exists: false, certificate: null };
    }
    return { exists: true, certificate: cert };
  }

  @Get(':id')
  @Permissions('READ_DOCUMENT', 'VIEW_INSPECTIONS', 'MANAGE_INSPECTIONS')
  findOne(@Param('id') id: string) {
    return this.certificatesService.findOne(id);
  }

  @Get(':id/pdf')
  @Permissions('READ_DOCUMENT', 'VIEW_INSPECTIONS', 'MANAGE_INSPECTIONS')
  async downloadPdf(
    @Param('id') id: string,
    @Query('view') view: string,
    @Res() res: any,
  ) {
    try {
      const buffer = await this.certificatesService.getOrGeneratePdf(id);
      const isInline = view === 'true';
      res.set({
        'Content-Type': 'application/pdf',
        'Content-Disposition': isInline
          ? `inline; filename=safety-certificate-${id.substring(0, 8)}.pdf`
          : `attachment; filename=safety-certificate-${id.substring(0, 8)}.pdf`,
        'Content-Length': buffer.length,
      });
      res.end(buffer);
    } catch (err) {
      console.error('[PDF Error] certificates/:id/pdf failed:', err?.message);
      const status = err?.status || 500;
      const message = err?.message || 'PDF generation failed';
      res.status(status).json({ error: message });
    }
  }

  @Patch(':id')
  @Permissions('MANAGE_INSPECTIONS', 'UPDATE_DOCUMENT')
  update(
    @Param('id') id: string,
    @Body() updateCertificateDto: UpdateCertificateDto,
  ) {
    return this.certificatesService.update(id, updateCertificateDto);
  }

  @Delete(':id')
  @Permissions('MANAGE_INSPECTIONS', 'DELETE_DOCUMENT')
  remove(@Param('id') id: string) {
    return this.certificatesService.remove(id);
  }
}
