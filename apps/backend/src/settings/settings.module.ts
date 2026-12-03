import { Module } from '@nestjs/common';
import { SettingsService } from './settings.service';
import { SettingsController } from './settings.controller';
import { PrismaModule } from '../prisma/prisma.module';
import { LocalStorageService } from '../common/services/local-storage.service';

@Module({
  imports: [PrismaModule],
  providers: [SettingsService, LocalStorageService],
  controllers: [SettingsController],
  exports: [SettingsService],
})
export class SettingsModule {}
