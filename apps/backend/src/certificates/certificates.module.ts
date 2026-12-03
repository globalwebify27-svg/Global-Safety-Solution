import { Module } from '@nestjs/common';
import { CertificatesService } from './certificates.service';
import { CertificatesController } from './certificates.controller';
import { CertificateTemplatesController } from './certificate-templates.controller';
import { PublicCertificatesController } from './public-certificates.controller';
import { PrismaModule } from '../prisma/prisma.module';
import { SettingsModule } from '../settings/settings.module';
import { LocalStorageService } from '../common/services/local-storage.service';

@Module({
  imports: [PrismaModule, SettingsModule],
  controllers: [
    CertificatesController,
    CertificateTemplatesController,
    PublicCertificatesController,
  ],
  providers: [CertificatesService, LocalStorageService],
  exports: [CertificatesService],
})
export class CertificatesModule {}
