import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import {
  computeCertificateStatus,
  diffDaysFromIstToday,
  toIstDateString,
} from '../common/utils/date-utils';

@Injectable()
export class ExpiryCronService {
  private readonly logger = new Logger(ExpiryCronService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationsService: NotificationsService,
  ) {}

  @Cron(CronExpression.EVERY_DAY_AT_MIDNIGHT)
  async checkCertificateExpiry(now: Date = new Date()) {
    this.logger.log('Starting check for certificate expirations (IST + Reminder deduplication)');

    const documents = await this.prisma.document.findMany({
      where: {
        category: 'CERTIFICATE',
        expiry_date: { not: null },
      },
      include: { client: true },
    });

    const today = new Date(now);
    today.setHours(0, 0, 0, 0);
    const standardIntervals = [90, 60, 30, 7, 0];

    for (const document of documents) {
      if (!document.expiry_date) continue;

      const leadDays = document.notification_lead_days ?? 30;
      const daysRemaining = diffDaysFromIstToday(document.expiry_date, now);
      if (daysRemaining === null) continue;

      const milestones = new Set<number>(standardIntervals);
      if (leadDays > 0) milestones.add(leadDays);

      let milestoneKey: number | null = null;
      if (daysRemaining < 0) {
        milestoneKey = -1; // Overdue
      } else if (milestones.has(daysRemaining)) {
        milestoneKey = daysRemaining;
      }

      if (milestoneKey === null) continue;

      const formattedDate = toIstDateString(document.expiry_date) || '';
      const clientSuffix = document.client?.name ? ` (${document.client.name})` : '';
      const title =
        milestoneKey < 0
          ? `Certificate Expired: ${document.name}`
          : milestoneKey === 0
            ? `Certificate Expires Today: ${document.name}`
            : `Certificate Due in ${milestoneKey}d: ${document.name}`;
      const message =
        milestoneKey < 0
          ? `Certificate Expired: ${document.name}${clientSuffix} expired on ${formattedDate}`
          : milestoneKey === 0
            ? `Certificate Due Today: ${document.name}${clientSuffix} expires today (${formattedDate})`
            : `Certificate Due Soon: ${document.name}${clientSuffix} expires in ${milestoneKey} days on ${formattedDate}`;

      try {
        const existingReminder = await this.prisma.reminder.findFirst({
          where: {
            reference_type: 'DOCUMENT',
            reference_id: document.id,
            reminder_for_days: milestoneKey,
            channel: 'SYSTEM',
          },
        });

        if (existingReminder) continue;

        await this.prisma.reminder.create({
          data: {
            reference_type: 'DOCUMENT',
            reference_id: document.id,
            reminder_date: today,
            reminder_for_days: milestoneKey,
            channel: 'SYSTEM',
            sent_at: new Date(),
            status: 'SENT',
          },
        });

        await this.notificationsService.notifyAdmins(
          title,
          message,
          milestoneKey <= 7 ? 'WARNING' : 'INFO',
          '/dashboard/documents/due',
        );
        this.logger.log(`Created deduplicated notification: ${title}`);
      } catch (error) {
        this.logger.error(`Failed to process expiry reminder for ${document.id}:`, error);
      }
    }
  }

  private async resolveUserClientId(userPayload?: any): Promise<string | undefined> {
    const userId = userPayload?.userId || userPayload?.id || userPayload?.sub;
    if (!userId) return undefined;

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        roles: { include: { role: true } },
      },
    });

    const isClient =
      user?.roles?.some(
        (ur: any) => ur.role?.name === 'CLIENT' || ur.role?.name === 'CLIENTS',
      ) || (user?.designation || '').toUpperCase().includes('CLIENT');

    if (isClient && user?.email) {
      const clientRecord = await this.prisma.client.findFirst({
        where: { email: user.email },
      });
      return clientRecord?.id;
    }
    return undefined;
  }

  async getDueCertificates(userPayload?: any) {
    const userClientId = await this.resolveUserClientId(userPayload);
    const documents = await this.prisma.document.findMany({
      where: {
        category: 'CERTIFICATE',
        expiry_date: { not: null },
        ...(userClientId ? { client_id: userClientId } : {}),
      },
      include: {
        client: true,
        project: true,
      },
      orderBy: {
        expiry_date: 'asc',
      },
    });

    return documents.map((doc) => {
      const leadDays = doc.notification_lead_days ?? 30;
      const computed = computeCertificateStatus(doc.expiry_date!, leadDays);

      return {
        ...doc,
        status: computed.status === 'EXPIRING' ? 'DUE_SOON' : computed.status,
        lifecycle_status: computed.status,
        days_remaining: computed.daysRemaining ?? 0,
      };
    });
  }

  async getDueStats(userPayload?: any) {
    const userClientId = await this.resolveUserClientId(userPayload);
    const documents = await this.prisma.document.findMany({
      where: {
        category: 'CERTIFICATE',
        expiry_date: { not: null },
        ...(userClientId ? { client_id: userClientId } : {}),
      },
      select: {
        expiry_date: true,
        notification_lead_days: true,
      },
    });

    let active = 0;
    let due_soon = 0;
    let expired = 0;

    documents.forEach((doc) => {
      const { status } = computeCertificateStatus(
        doc.expiry_date!,
        doc.notification_lead_days ?? 30,
      );
      if (status === 'EXPIRED') {
        expired++;
      } else if (status === 'EXPIRING') {
        due_soon++;
      } else {
        active++;
      }
    });

    return {
      total: documents.length,
      active,
      due_soon,
      expired,
    };
  }
}
