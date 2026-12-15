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
import { CertificatesService } from './certificates.service';
import {
  CreateCertificateTemplateDto,
  UpdateCertificateTemplateDto,
} from './dto/create-template.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { Permissions } from '../auth/decorators/permissions.decorator';

@Controller('certificate-templates')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class CertificateTemplatesController {
  constructor(private readonly certificatesService: CertificatesService) {}

  @Post()
  @Permissions('UPDATE_SETTING')
  create(@Body() dto: CreateCertificateTemplateDto) {
    return this.certificatesService.createTemplate(dto);
  }

  @Get()
  @Permissions('READ_SETTING', 'VIEW_INSPECTIONS', 'MANAGE_INSPECTIONS', 'VIEW_FIELD_TASKS', 'CREATE_DOCUMENT')
  findAll() {
    return this.certificatesService.findAllTemplates();
  }

  @Get(':id')
  @Permissions('READ_SETTING', 'VIEW_INSPECTIONS', 'MANAGE_INSPECTIONS', 'VIEW_FIELD_TASKS', 'CREATE_DOCUMENT')
  findOne(@Param('id') id: string) {
    return this.certificatesService.findOneTemplate(id);
  }

  @Patch(':id')
  @Permissions('UPDATE_SETTING')
  update(
    @Param('id') id: string,
    @Body() dto: UpdateCertificateTemplateDto,
  ) {
    return this.certificatesService.updateTemplate(id, dto);
  }

  @Delete(':id')
  @Permissions('UPDATE_SETTING')
  remove(@Param('id') id: string) {
    return this.certificatesService.removeTemplate(id);
  }
}
