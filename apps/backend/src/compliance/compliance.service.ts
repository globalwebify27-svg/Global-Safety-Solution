import { Injectable, Logger, Optional } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { Cron, CronExpression } from '@nestjs/schedule';
import { NotificationsService } from '../notifications/notifications.service';
import {
  computeCertificateStatus,
  toIstDateString,
} from '../common/utils/date-utils';

@Injectable()
export class ComplianceService {
  private readonly logger = new Logger(ComplianceService.name);

  constructor(
    private prisma: PrismaService,
    @Optional() private notificationsService?: NotificationsService,
  ) {}

  async findAll() {
    const records = await this.prisma.compliance.findMany({
      include: { client: true, project: true, logs: true, documents: true },
      orderBy: { created_at: 'desc' },
    });

    return records.map((comp) => {
      if (!comp.expiry_date || comp.status === 'RENEWED') {
        return comp;
      }
      const computed = computeCertificateStatus(
        comp.expiry_date,
        comp.notification_lead_days ?? 30,
      );
      return {
        ...comp,
        status: computed.status,
        days_remaining: computed.daysRemaining,
      };
    });
  }

  async findOne(id: string) {
    const comp = await this.prisma.compliance.findUnique({
      where: { id },
      include: { client: true, project: true, logs: true, documents: true },
    });
    if (!comp) return null;
    if (!comp.expiry_date || comp.status === 'RENEWED') return comp;

    const computed = computeCertificateStatus(
      comp.expiry_date,
      comp.notification_lead_days ?? 30,
    );
    return {
      ...comp,
      status: computed.status,
      days_remaining: computed.daysRemaining,
    };
  }

  async create(data: any) {
    const expiryDate = data.expiry_date ? new Date(data.expiry_date) : null;
    const leadDays =
      data.notification_lead_days !== undefined && data.notification_lead_days !== null
        ? Number(data.notification_lead_days)
        : 30;
    const computedStatus = expiryDate
      ? computeCertificateStatus(expiryDate, leadDays).status
      : data.status || 'ACTIVE';

    return this.prisma.compliance.create({
      data: {
        client_id: data.client_id,
        project_id: data.project_id || null,
        compliance_type: data.compliance_type,
        certificate_name: data.certificate_name || null,
        reference_number: data.reference_number || null,
        issuing_authority: data.issuing_authority || null,
        issue_date: data.issue_date ? new Date(data.issue_date) : null,
        expiry_date: expiryDate,
        renewal_cycle_days:
          data.renewal_cycle_days !== undefined ? Number(data.renewal_cycle_days) : null,
        notification_lead_days: leadDays,
        description: data.description || null,
        is_historical: Boolean(data.is_historical),
        status: computedStatus,
      },
      include: { client: true, project: true },
    });
  }

  async update(id: string, data: any) {
    const existing = await this.prisma.compliance.findUnique({ where: { id } });
    const nextExpiry =
      data.expiry_date !== undefined
        ? data.expiry_date
          ? new Date(data.expiry_date)
          : null
        : existing?.expiry_date || null;
    const nextLead =
      data.notification_lead_days !== undefined
        ? Number(data.notification_lead_days)
        : existing?.notification_lead_days ?? 30;

    let nextStatus = data.status;
    if (nextStatus !== 'RENEWED' && nextExpiry && (data.expiry_date !== undefined || data.notification_lead_days !== undefined)) {
      nextStatus = computeCertificateStatus(nextExpiry, nextLead).status;
    }

    return this.prisma.compliance.update({
      where: { id },
      data: {
        ...data,
        ...(nextStatus ? { status: nextStatus } : {}),
      },
    });
  }

  async remove(id: string) {
    return this.prisma.compliance.delete({ where: { id } });
  }

  @Cron(CronExpression.EVERY_DAY_AT_MIDNIGHT)
  async checkExpiringCompliances(now: Date = new Date()) {
    this.logger.log('Running daily compliance expiry check...');

    const compliances = await this.prisma.compliance.findMany({
      where: {
        expiry_date: { not: null },
        status: { not: 'RENEWED' },
      },
      include: { client: true },
    });

    const today = new Date(now);
    today.setHours(0, 0, 0, 0);

    const standardIntervals = [90, 60, 30, 7, 0];

    for (const comp of compliances) {
      if (!comp.expiry_date) continue;

      const leadDays = comp.notification_lead_days ?? 30;
      const { status: computedStatus, daysRemaining } = computeCertificateStatus(
        comp.expiry_date,
        leadDays,
        now,
      );

      if (comp.status !== computedStatus) {
        await this.prisma.compliance.update({
          where: { id: comp.id },
          data: { status: computedStatus },
        });
      }

      if (daysRemaining === null) continue;

      const milestoneSet = new Set<number>(standardIntervals);
      if (leadDays > 0) milestoneSet.add(leadDays);

      let milestoneKey: number | null = null;
      if (daysRemaining < 0) {
        milestoneKey = -1; // Overdue once-only reminder
      } else if (milestoneSet.has(daysRemaining)) {
        milestoneKey = daysRemaining;
      }

      if (milestoneKey === null) continue;

      const existing = await this.prisma.reminder.findFirst({
        where: {
          reference_type: 'COMPLIANCE',
          reference_id: comp.id,
          reminder_for_days: milestoneKey,
          channel: 'SYSTEM',
        },
      });

      if (existing) continue;

      try {
        await this.prisma.reminder.create({
          data: {
            reference_type: 'COMPLIANCE',
            reference_id: comp.id,
            reminder_date: today,
            reminder_for_days: milestoneKey,
            channel: 'SYSTEM',
            sent_at: new Date(),
            status: 'SENT',
          },
        });
      } catch {
        // Unique constraint guard handles concurrent cron invocations idempotently
        continue;
      }

      const certLabel =
        comp.certificate_name || comp.reference_number || comp.compliance_type;
      const expiryStr = toIstDateString(comp.expiry_date) || '';
      const clientLabel = comp.client?.name ? ` (${comp.client.name})` : '';
      const title =
        milestoneKey < 0
          ? `Compliance Expired: ${certLabel}`
          : milestoneKey === 0
            ? `Compliance Expires Today: ${certLabel}`
            : `Compliance Expiring in ${milestoneKey}d: ${certLabel}`;
      const message =
        milestoneKey < 0
          ? `${certLabel}${clientLabel} expired on ${expiryStr}.`
          : milestoneKey === 0
            ? `${certLabel}${clientLabel} expires today (${expiryStr}).`
            : `${certLabel}${clientLabel} expires in ${milestoneKey} days on ${expiryStr}.`;

      if (this.notificationsService) {
        await this.notificationsService
          .notifyAdmins(title, message, milestoneKey <= 7 ? 'WARNING' : 'INFO', '/dashboard/compliance')
          .catch(() => {});
      }

      this.logger.log(
        `Generated milestone=${milestoneKey} reminder for compliance ${comp.id}`,
      );
    }
  }
}
