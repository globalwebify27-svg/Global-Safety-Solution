import {
  Controller,
  Get,
  Patch,
  Post,
  Put,
  Body,
  UseGuards,
  Req,
  UseInterceptors,
  UploadedFile,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { SettingsService } from './settings.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { Permissions } from '../auth/decorators/permissions.decorator';

@Controller('settings')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class SettingsController {
  constructor(private readonly settingsService: SettingsService) {}

  @Get()
  findAll() {
    return this.settingsService.findAll();
  }

  @Get('audit-logs')
  @Permissions('READ_SETTING')
  getAuditLogs() {
    return this.settingsService.getAuditLogs();
  }

  @Get('certificate-config')
  @Permissions('READ_SETTING', 'VIEW_INSPECTIONS', 'MANAGE_INSPECTIONS')
  getCertificateConfig() {
    return this.settingsService.getCertificateConfiguration();
  }

  @Post('certificate-assets/upload')
  @Permissions('UPDATE_SETTING')
  @UseInterceptors(FileInterceptor('file'))
  uploadCertificateAsset(
    @UploadedFile() file: any,
    @Body('assetType') assetType: string,
  ) {
    return this.settingsService.uploadCertificateAsset(file, assetType);
  }

  @Put('certificate-config')
  @Permissions('UPDATE_SETTING')
  saveCertificateConfig(
    @Body()
    body: {
      signature_url?: string | null;
      stamp_url?: string | null;
      competent_person_name?: string;
      designation?: string;
    },
    @Req() req: any,
  ) {
    const userId = req.user?.userId || req.user?.id || req.user?.sub;
    return this.settingsService.saveCertificateConfiguration(body, userId);
  }

  @Patch()
  @Permissions('UPDATE_SETTING')
  update(@Body() settings: Record<string, string>, @Req() req: any) {
    const userId = req.user?.userId;
    return this.settingsService.updateBatch(settings, userId);
  }
}
