import { Module } from '@nestjs/common';
import { LeadsService } from './leads.service';
import { LeadsController } from './leads.controller';
import { EmailManagementModule } from '../email-management/email-management.module';

@Module({
  imports: [EmailManagementModule],
  controllers: [LeadsController],
  providers: [LeadsService],
})
export class LeadsModule {}
