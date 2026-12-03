import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { TemplateEngineService } from './template-engine.service';
import { diffDaysFromIstToday, toIstDateString } from '../common/utils/date-utils';

@Injectable()
export class EmailCronService {
  private readonly logger = new Logger(EmailCronService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly templateEngine: TemplateEngineService,
  ) {}

  /**
   * Daily Midnight Cron Job - Sends idempotent milestone reminder emails
   * (30, 15, 7, 0 days & first overdue day -1), deduplicated via Reminder table.
   */
  @Cron(CronExpression.EVERY_DAY_AT_MIDNIGHT)
  async checkDailyCertificateExpiries(now: Date = new Date()) {
    this.logger.log('[EmailCron] Running daily certificate expiry & renewal scan...');
    try {
      const today = new Date(now);
      today.setHours(0, 0, 0, 0);

      const expiringDocs = await this.prisma.document.findMany({
        where: {
          category: 'CERTIFICATE',
          expiry_date: { not: null },
        },
        include: { client: true },
      });

      const baseMilestones = [30, 15, 7, 0];
      let sentCount = 0;

      for (const doc of expiringDocs) {
        if (!doc.client?.email || !doc.expiry_date) continue;

        const daysDiff = diffDaysFromIstToday(doc.expiry_date, now);
        if (daysDiff === null) continue;

        const milestones = new Set<number>(baseMilestones);
        if (doc.notification_lead_days && doc.notification_lead_days > 0) {
          milestones.add(doc.notification_lead_days);
        }

        let milestoneKey: number | null = null;
        if (daysDiff < 0) {
          milestoneKey = -1; // Send overdue email once
        } else if (milestones.has(daysDiff)) {
          milestoneKey = daysDiff;
        }

        if (milestoneKey === null) continue;

        const existingReminder = await this.prisma.reminder.findFirst({
          where: {
            reference_type: 'DOCUMENT',
            reference_id: doc.id,
            reminder_for_days: milestoneKey,
            channel: 'EMAIL',
          },
        });

        if (existingReminder) continue;

        try {
          await this.prisma.reminder.create({
            data: {
              reference_type: 'DOCUMENT',
              reference_id: doc.id,
              reminder_date: today,
              reminder_for_days: milestoneKey,
              channel: 'EMAIL',
              sent_at: new Date(),
              status: 'SENT',
            },
          });
        } catch {
          // Concurrent duplicate prevented by unique constraint
          continue;
        }

        const formattedExpiry = toIstDateString(doc.expiry_date) || '';
        await this.templateEngine.sendTemplatedEmail({
          templateCode: 'CERTIFICATE_EXPIRING_15',
          to: doc.client.email,
          context: {
            client_name: doc.client.name,
            certificate_name: doc.name,
            expiry_date: formattedExpiry,
            days_remaining: String(daysDiff),
          },
          module: 'COMPLIANCE',
        });
        sentCount++;
      }

      this.logger.log(`[EmailCron] Queued ${sentCount} deduplicated certificate expiry emails.`);
    } catch (err: any) {
      this.logger.error(`[EmailCron] Error during daily certificate expiry scan: ${err?.message}`);
    }
  }
}
