import * as crypto from 'crypto';
import { BadRequestException } from '@nestjs/common';

jest.mock('uuid', () => ({
  v4: () => crypto.randomUUID(),
}));
import {
  computeCertificateStatus,
  diffDaysFromIstToday,
  getTodayIstDateString,
  toIstDateString,
} from '../common/utils/date-utils';
import { DocumentsService } from './documents.service';
import { ExpiryCronService } from './expiry-cron.service';
import { ComplianceService } from '../compliance/compliance.service';
import { EmailCronService } from '../email-management/email-cron.service';
import { NotificationsService } from '../notifications/notifications.service';

describe('Phase 4: Historical Certificate Upload, IST Status & Deduplicated Reminders', () => {
  let docStore: Map<string, any>;
  let complianceStore: Map<string, any>;
  let complianceLogStore: any[];
  let reminderStore: any[];
  let notificationStore: any[];
  let userStore: Map<string, any>;
  let clientStore: Map<string, any>;
  let projectStore: Map<string, any>;
  let mockPrisma: any;
  let mockTemplateEngine: any;
  let notificationsService: NotificationsService;
  let documentsService: DocumentsService;
  let complianceService: ComplianceService;
  let expiryCronService: ExpiryCronService;
  let emailCronService: EmailCronService;

  beforeEach(() => {
    docStore = new Map();
    complianceStore = new Map();
    complianceLogStore = [];
    reminderStore = [];
    notificationStore = [];
    userStore = new Map([
      [
        'admin-1',
        {
          id: 'admin-1',
          email: 'admin@globalsafety.com',
          is_active: true,
          roles: [{ role: { name: 'SUPER_ADMIN' } }],
        },
      ],
      [
        'client-user-1',
        {
          id: 'client-user-1',
          email: 'buyer@client.com',
          is_active: true,
          roles: [{ role: { name: 'CLIENT' } }],
        },
      ],
    ]);
    clientStore = new Map([
      ['client-1', { id: 'client-1', name: 'Tata Steel Ltd', email: 'safety@tatasteel.test' }],
    ]);
    projectStore = new Map([
      ['proj-1', { id: 'proj-1', name: 'Jamshedpur Plant Phase 2', client_id: 'client-1' }],
    ]);

    mockPrisma = {
      user: {
        findUnique: jest.fn(async ({ where }: any) => userStore.get(where.id) || null),
        findMany: jest.fn(async ({ where }: any = {}) => {
          const all = Array.from(userStore.values());
          if (where?.OR) {
            return all.filter((u) => {
              const adminEmails = where.OR[0]?.email?.in || [];
              const adminRoleNames = where.OR[1]?.roles?.some?.role?.name?.in || [];
              const hasAdminEmail = adminEmails.includes(u.email);
              const hasAdminRole = (u.roles || []).some((ur: any) =>
                adminRoleNames.includes(ur.role?.name),
              );
              return (where.is_active === undefined || u.is_active === where.is_active) && (hasAdminEmail || hasAdminRole);
            });
          }
          return all;
        }),
      },
      client: {
        findUnique: jest.fn(async ({ where }: any) => clientStore.get(where.id) || null),
        findFirst: jest.fn(async () => null),
      },
      project: {
        findUnique: jest.fn(async ({ where }: any) => projectStore.get(where.id) || null),
      },
      lead: {
        findUnique: jest.fn(async () => null),
      },
      compliance: {
        findUnique: jest.fn(async ({ where }: any) => complianceStore.get(where.id) || null),
        findFirst: jest.fn(async ({ where }: any = {}) => {
          return (
            Array.from(complianceStore.values()).find(
              (c) =>
                (!where?.client_id || c.client_id === where.client_id) &&
                (!where?.reference_number || c.reference_number === where.reference_number),
            ) || null
          );
        }),
        findMany: jest.fn(async ({ where }: any = {}) => {
          return Array.from(complianceStore.values())
            .filter((c) => {
              if (where?.expiry_date?.not === null && !c.expiry_date) return false;
              if (where?.status?.not && c.status === where.status.not) return false;
              return true;
            })
            .map((c) => ({ ...c, client: clientStore.get(c.client_id) || null }));
        }),
        create: jest.fn(async ({ data }: any) => {
          const id = `comp-${complianceStore.size + 1}`;
          const rec = { id, created_at: new Date(), updated_at: new Date(), ...data };
          complianceStore.set(id, rec);
          return rec;
        }),
        update: jest.fn(async ({ where, data }: any) => {
          const existing = complianceStore.get(where.id);
          const updated = { ...existing, ...data, updated_at: new Date() };
          complianceStore.set(where.id, updated);
          return updated;
        }),
      },
      complianceLog: {
        create: jest.fn(async ({ data }: any) => {
          const log = { id: `clog-${complianceLogStore.length + 1}`, ...data };
          complianceLogStore.push(log);
          return log;
        }),
      },
      document: {
        findMany: jest.fn(async ({ where }: any = {}) => {
          return Array.from(docStore.values())
            .filter((d) => {
              if (where?.category && d.category !== where.category) return false;
              if (where?.expiry_date?.not === null && !d.expiry_date) return false;
              return true;
            })
            .map((d) => ({ ...d, client: clientStore.get(d.client_id) || null }));
        }),
        create: jest.fn(async ({ data }: any) => {
          const id = `doc-${docStore.size + 1}`;
          const uploadTime = new Date('2026-12-03T06:00:00Z');
          const rec = { id, created_at: uploadTime, updated_at: uploadTime, ...data };
          docStore.set(id, rec);
          return rec;
        }),
      },
      reminder: {
        findFirst: jest.fn(async ({ where }: any) => {
          return (
            reminderStore.find(
              (r) =>
                r.reference_type === where.reference_type &&
                r.reference_id === where.reference_id &&
                r.reminder_for_days === where.reminder_for_days &&
                r.channel === where.channel,
            ) || null
          );
        }),
        create: jest.fn(async ({ data }: any) => {
          const dup = reminderStore.find(
            (r) =>
              r.reference_type === data.reference_type &&
              r.reference_id === data.reference_id &&
              r.reminder_for_days === data.reminder_for_days &&
              r.channel === data.channel,
          );
          if (dup) throw new Error('Unique constraint failed on reminders_dedup_unique');
          const rec = { id: `rem-${reminderStore.length + 1}`, ...data };
          reminderStore.push(rec);
          return rec;
        }),
      },
      notification: {
        create: jest.fn(async ({ data }: any) => {
          const rec = { id: `notif-${notificationStore.length + 1}`, ...data };
          notificationStore.push(rec);
          return rec;
        }),
      },
    };

    mockTemplateEngine = {
      sendTemplatedEmail: jest.fn(async () => ({ success: true })),
    };

    notificationsService = new NotificationsService(mockPrisma);
    documentsService = new DocumentsService(
      mockPrisma,
      {} as any,
      mockTemplateEngine,
      {} as any,
    );
    complianceService = new ComplianceService(mockPrisma, notificationsService);
    expiryCronService = new ExpiryCronService(mockPrisma, notificationsService);
    emailCronService = new EmailCronService(mockPrisma, mockTemplateEngine);
  });

  it('computes Asia/Kolkata (IST) dates and ACTIVE / EXPIRING / EXPIRED statuses accurately', () => {
    // 2026-06-15T18:35:00.000Z === 2026-06-16 00:05 IST
    const nowIst = new Date('2026-06-15T18:35:00.000Z');
    expect(getTodayIstDateString(nowIst)).toBe('2026-06-16');
    expect(toIstDateString('2026-06-16')).toBe('2026-06-16');
    expect(toIstDateString(new Date('2026-06-16T00:00:00.000Z'))).toBe('2026-06-16');

    expect(diffDaysFromIstToday('2026-06-16', nowIst)).toBe(0);
    expect(computeCertificateStatus('2026-06-16', 30, nowIst)).toEqual({
      status: 'EXPIRING',
      daysRemaining: 0,
    });
    expect(computeCertificateStatus('2026-06-15', 30, nowIst)).toEqual({
      status: 'EXPIRED',
      daysRemaining: -1,
    });
    expect(computeCertificateStatus('2026-08-15', 30, nowIst)).toEqual({
      status: 'ACTIVE',
      daysRemaining: 60,
    });
    expect(computeCertificateStatus('2026-08-15', 60, nowIst)).toEqual({
      status: 'EXPIRING',
      daysRemaining: 60,
    });
  });

  it('imports historical 2022/2023/future certificates, preserves original dates, and syncs to Compliance + Logs', async () => {
    const expired2022 = await documentsService.create(
      {
        name: 'Gantry Crane Test Certificate 2022',
        category: 'CERTIFICATE',
        certificate_number: 'GSS/2022/0041',
        certificate_type: 'TPI Lifting',
        issuing_authority: 'Global Safety Solution',
        client_id: 'client-1',
        project_id: 'proj-1',
        issue_date: '2022-05-10',
        expiry_date: '2023-05-09',
        notification_lead_days: '30',
        is_historical: 'true',
        file_url: '/public/uploads/hist-2022.pdf',
        file_type: 'PDF',
        file_size: 204800,
        notes: 'Digitized 2022 inspection archive',
      },
      'admin-1',
    );

    expect(expired2022.is_historical).toBe(true);
    expect(expired2022.certificate_number).toBe('GSS/2022/0041');
    expect(toIstDateString(expired2022.test_date)).toBe('2022-05-10');
    expect(toIstDateString(expired2022.expiry_date)).toBe('2023-05-09');
    expect(expired2022.computed_status).toBe('EXPIRED');
    expect(expired2022.compliance?.status).toBe('EXPIRED');
    expect(expired2022.compliance?.project_id).toBe('proj-1');
    expect(complianceLogStore).toHaveLength(1);
    expect(complianceLogStore[0].action).toBe('HISTORICAL_CERTIFICATE_UPLOADED');

    // Reject impossible expiry before issue date
    await expect(
      documentsService.create({
        name: 'Invalid Date Cert',
        category: 'CERTIFICATE',
        issue_date: '2025-05-01',
        expiry_date: '2024-01-01',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('deduplicates notifications and reminder emails across ComplianceService, ExpiryCronService, and EmailCronService, notifying admins only', async () => {
    const fixedNow = new Date('2026-06-01T00:05:00+05:30'); // 2026-06-01 IST

    // Certificate expiring in exactly 15 days (2026-06-16 IST)
    docStore.set('doc-exp15', {
      id: 'doc-exp15',
      name: 'Boiler Safety Cert 2025',
      category: 'CERTIFICATE',
      client_id: 'client-1',
      expiry_date: new Date('2026-06-16T00:00:00.000Z'),
      notification_lead_days: 15,
    });

    // Compliance record already past expiry -> transitions ACTIVE -> EXPIRED and triggers overdue once
    complianceStore.set('comp-ov1', {
      id: 'comp-ov1',
      client_id: 'client-1',
      compliance_type: 'Fire NOC',
      certificate_name: 'Plant Fire NOC 2024',
      expiry_date: new Date('2026-05-25T00:00:00.000Z'),
      notification_lead_days: 30,
      status: 'ACTIVE',
    });

    // Run all 3 cron jobs TWICE back-to-back
    await complianceService.checkExpiringCompliances(fixedNow);
    await complianceService.checkExpiringCompliances(fixedNow);

    await expiryCronService.checkCertificateExpiry(fixedNow);
    await expiryCronService.checkCertificateExpiry(fixedNow);

    await emailCronService.checkDailyCertificateExpiries(fixedNow);
    await emailCronService.checkDailyCertificateExpiries(fixedNow);

    // Compliance status transitioned from ACTIVE -> EXPIRED
    expect(complianceStore.get('comp-ov1')?.status).toBe('EXPIRED');

    // Only 1 email queued (for 15-day doc), zero duplicates on 2nd run
    expect(mockTemplateEngine.sendTemplatedEmail).toHaveBeenCalledTimes(1);

    // Exactly 2 admin notifications (1 compliance overdue + 1 doc due in 15d), never sent to client-user-1
    expect(notificationStore).toHaveLength(2);
    expect(notificationStore.every((n) => n.user_id === 'admin-1')).toBe(true);
    expect(reminderStore).toHaveLength(3); // 1 COMPLIANCE/SYSTEM, 1 DOCUMENT/SYSTEM, 1 DOCUMENT/EMAIL
  });
});
