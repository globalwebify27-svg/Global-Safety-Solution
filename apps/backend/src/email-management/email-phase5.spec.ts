import * as crypto from 'crypto';
import { Reflector } from '@nestjs/core';

jest.mock('uuid', () => ({
  v4: () => crypto.randomUUID(),
}));

const mockCreateTransport = jest.fn(() => ({
  sendMail: jest.fn(),
  verify: jest.fn(),
}));

jest.mock('nodemailer', () => ({
  createTransport: mockCreateTransport,
}));

import { PERMISSIONS_KEY } from '../auth/decorators/permissions.decorator';
import { ClientsService } from '../clients/clients.service';
import { decrypt, encrypt } from '../common/utils/crypto.util';
import { EmailManagementController } from './email-management.controller';
import { EmailManagementService } from './email-management.service';
import { EmailQueueService } from './email-queue.service';
import { MailService } from './mail.service';
import {
  checkGmailCompatibilityWarnings,
  getDefaultTemplatesCatalog,
  htmlToPlainText,
  sanitizePublicUrl,
  TemplateEngineService,
} from './template-engine.service';

describe('Phase 5: Email Template Audit, Full Editor, SMTP Security & Gmail Compatibility', () => {
  let smtpStore: any[];
  let templateStore: Map<string, any>;
  let brandingStore: any[];
  let emailLogStore: any[];
  let notificationRuleStore: Map<string, any>;
  let mockPrisma: any;
  let mockMailService: any;
  let mockEmailQueue: any;
  let templateEngine: TemplateEngineService;
  let emailManagementService: EmailManagementService;

  beforeEach(() => {
    jest.clearAllMocks();
    smtpStore = [];
    templateStore = new Map();
    brandingStore = [
      {
        id: 'brand-1',
        company_name: 'Global Safety Solution',
        company_logo_url: 'https://cdn.globalsafetysolution.in/logo.png',
        footer_text: 'Authorized Safety Compliance Partner',
        support_email: 'support@globalsafetysolution.in',
        support_phone: '+91-9876543210',
        website_url: 'https://globalsafetysolution.in',
        facebook_url: 'https://facebook.com/gss',
        linkedin_url: 'https://linkedin.com/company/gss',
        instagram_url: 'https://instagram.com/gss',
      },
    ];
    emailLogStore = [];
    notificationRuleStore = new Map();

    const findEmailTemplate = ({ where }: any = {}) => {
      if (!where) return null;
      if (where.id && templateStore.has(where.id)) {
        return templateStore.get(where.id);
      }
      if (where.code) {
        return (
          Array.from(templateStore.values()).find(
            (t) => t.code === where.code,
          ) || null
        );
      }
      if (Array.isArray(where.OR)) {
        for (const cond of where.OR) {
          if (cond.id && templateStore.has(cond.id)) {
            return templateStore.get(cond.id);
          }
          if (cond.code) {
            const found = Array.from(templateStore.values()).find(
              (t) => t.code === cond.code,
            );
            if (found) return found;
          }
        }
      }
      return null;
    };

    mockPrisma = {
      smtpConfig: {
        findFirst: jest.fn(async ({ orderBy }: any = {}) => {
          if (smtpStore.length === 0) return null;
          return orderBy?.created_at === 'desc'
            ? smtpStore[smtpStore.length - 1]
            : smtpStore[0];
        }),
        create: jest.fn(async ({ data }: any) => {
          const row = {
            id: crypto.randomUUID(),
            created_at: new Date(),
            ...data,
          };
          smtpStore.push(row);
          return row;
        }),
        update: jest.fn(async ({ where, data }: any) => {
          const idx = smtpStore.findIndex((r) => r.id === where.id);
          if (idx === -1) throw new Error('SMTP config not found');
          smtpStore[idx] = { ...smtpStore[idx], ...data };
          return smtpStore[idx];
        }),
      },
      emailTemplate: {
        findMany: jest.fn(async () => Array.from(templateStore.values())),
        findFirst: jest.fn(async (args: any) => findEmailTemplate(args)),
        findUnique: jest.fn(async (args: any) => findEmailTemplate(args)),
        create: jest.fn(async ({ data }: any) => {
          const row = {
            id: data.id || crypto.randomUUID(),
            created_at: new Date(),
            updated_at: new Date(),
            ...data,
          };
          templateStore.set(row.id, row);
          return row;
        }),
        update: jest.fn(async ({ where, data }: any) => {
          const existing = findEmailTemplate({ where });
          if (!existing) throw new Error('Template not found');
          const updated = {
            ...existing,
            ...data,
            updated_at: new Date(),
          };
          templateStore.set(updated.id, updated);
          return updated;
        }),
        upsert: jest.fn(async ({ where, create, update }: any) => {
          const existing = findEmailTemplate({ where });
          if (existing) {
            const updated = { ...existing, ...update, updated_at: new Date() };
            templateStore.set(updated.id, updated);
            return updated;
          }
          const row = {
            id: create.id || crypto.randomUUID(),
            created_at: new Date(),
            updated_at: new Date(),
            ...create,
          };
          templateStore.set(row.id, row);
          return row;
        }),
        delete: jest.fn(async ({ where }: any) => {
          const existing = templateStore.get(where.id);
          templateStore.delete(where.id);
          return existing;
        }),
      },
      emailBranding: {
        findFirst: jest.fn(async () => brandingStore[0] || null),
        create: jest.fn(async ({ data }: any) => {
          const row = { id: crypto.randomUUID(), ...data };
          brandingStore = [row];
          return row;
        }),
        update: jest.fn(async ({ where, data }: any) => {
          brandingStore[0] = { ...brandingStore[0], ...data, id: where.id };
          return brandingStore[0];
        }),
      },
      emailLog: {
        create: jest.fn(async ({ data }: any) => {
          const row = {
            id: crypto.randomUUID(),
            created_at: new Date(),
            ...data,
          };
          emailLogStore.push(row);
          return row;
        }),
        findUnique: jest.fn(async ({ where }: any) => {
          return emailLogStore.find((l) => l.id === where.id) || null;
        }),
        findMany: jest.fn(async () => [...emailLogStore]),
        update: jest.fn(async ({ where, data }: any) => {
          const idx = emailLogStore.findIndex((l) => l.id === where.id);
          if (idx === -1) throw new Error('EmailLog not found');
          emailLogStore[idx] = { ...emailLogStore[idx], ...data };
          return emailLogStore[idx];
        }),
      },
      notificationRule: {
        findUnique: jest.fn(async ({ where }: any) => {
          return notificationRuleStore.get(where.event_code) || null;
        }),
        findFirst: jest.fn(async ({ where }: any) => {
          const candidates = Array.isArray(where?.OR)
            ? where.OR.map((c: any) => c.event_name).filter(Boolean)
            : where?.event_name
              ? [where.event_name]
              : [];
          for (const key of candidates) {
            if (notificationRuleStore.has(key)) return notificationRuleStore.get(key);
          }
          return null;
        }),
        findMany: jest.fn(async () => Array.from(notificationRuleStore.values())),
      },
      user: {
        findFirst: jest.fn(async () => null),
      },
      client: {
        findFirst: jest.fn(async () => null),
      },
      clientContact: {
        findFirst: jest.fn(async () => null),
      },
      lead: {
        findFirst: jest.fn(async () => null),
      },
      $executeRawUnsafe: jest.fn(async () => 0),
    };

    mockMailService = {
      sendMail: jest.fn(async (opts: any) => ({
        messageId: 'msg-123',
        accepted: [opts.to],
        rejected: [],
      })),
      verifySmtp: jest.fn(async () => ({ success: true })),
    };

    mockEmailQueue = {
      enqueueEmail: jest.fn(async (payload: any) => {
        return mockPrisma.emailLog.create({
          data: {
            recipient: payload.recipient,
            subject: payload.subject,
            body_html: payload.bodyHtml,
            body_text: payload.bodyText || null,
            module: payload.module || 'GENERAL',
            status: 'QUEUED',
            attempts: 0,
            max_attempts: 3,
          },
        });
      }),
    };

    templateEngine = new TemplateEngineService(
      mockPrisma,
      mockMailService,
      mockEmailQueue,
      {} as any,
      {} as any,
    );

    emailManagementService = new EmailManagementService(
      mockPrisma,
      mockMailService,
      templateEngine,
    );
  });

  it('AUTO-P5-01: renders Gmail-compatible table layout with MSO container, hidden preheader, inline styles, and bounded logo img', async () => {
    const rendered = await templateEngine.renderTemplate('QUOTATION_PROPOSAL', {
      client_name: 'Acme Safety',
      quotation_number: 'QT-2026-01',
      total_amount: '25000',
      acceptance_link: 'https://globalsafetysolution.in/quotations/qt-1',
    });

    expect(rendered.html).toContain('<table');
    expect(rendered.html).toContain('<!--[if (gte mso 9)|(IE)]>');
    expect(rendered.html).toContain('max-width:600px');
    expect(rendered.html).toContain('display:none');
    expect(rendered.html).toContain('width="160"');
    expect(rendered.html).toContain('alt="Global Safety Solution"');
    expect(rendered.html).toContain(
      'https://globalsafetysolution.in/quotations/qt-1',
    );
    expect(rendered.gmailWarnings).toEqual([]);
  });

  it('AUTO-P5-02: sanitizes dangerous URLs and detects Gmail compatibility hazards on private/inline logos and insecure links', () => {
    expect(sanitizePublicUrl('javascript:alert(1)')).toBe('');
    expect(sanitizePublicUrl('data:text/html,<script>alert(1)</script>')).toBe('');
    expect(sanitizePublicUrl('https://globalsafetysolution.in/verify')).toBe(
      'https://globalsafetysolution.in/verify',
    );

    const warnings = checkGmailCompatibilityWarnings(
      {
        custom_logo_url: 'data:image/png;base64,iVBORw0KGgoAAAANS',
        button_url: 'http://localhost:3000/test',
        body_html: '<div class="flex"><img src="/uploads/local.png" /></div>',
      },
      { company_logo_url: 'http://localhost:3001/logo.png' },
    );

    expect(warnings.length).toBeGreaterThanOrEqual(2);
    expect(warnings.some((w) => /base64|data:|public/i.test(w))).toBe(true);
    expect(warnings.some((w) => /localhost|relative|public/i.test(w))).toBe(true);
  });

  it('AUTO-P5-03: converts rendered HTML emails cleanly to plain text fallback for multipart/alternative delivery', async () => {
    const plain = htmlToPlainText(
      '<h1>Hello</h1><p>Please check <a href="https://globalsafetysolution.in/doc">your portal</a>.</p>',
    );
    expect(plain).toContain('Hello');
    expect(plain).toContain('your portal');
    expect(plain).toContain('https://globalsafetysolution.in/doc');
    expect(plain).not.toContain('<h1>');

    const rendered = await templateEngine.renderTemplate('INVOICE_GENERATED', {
      client_name: 'Delta Corp',
      invoice_number: 'INV-991',
      amount: '15000',
      due_date: '2026-12-31',
    });

    expect(rendered.text.length).toBeGreaterThan(20);
    expect(rendered.text).toContain('Delta Corp');
    expect(rendered.text).toContain('INV-991');
  });

  it('AUTO-P5-04: supports {var} and {{var}} placeholders and escapes untrusted HTML while preserving designated rich HTML fields', () => {
    const result = templateEngine.replacePlaceholders(
      '<p>Client: {client_name} / {{project_name}}</p>{inspection_summary}{custom_message}',
      {
        client_name: '<script>alert(1)</script>',
        project_name: 'Crane & Rigging',
        inspection_summary: '<ul><li>Passed</li></ul>',
        custom_message: '<strong>Approved</strong>',
      },
      true,
    );

    expect(result).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(result).toContain('Crane &amp; Rigging');
    expect(result).toContain('<ul><li>Passed</li></ul>');
    expect(result).toContain('<strong>Approved</strong>');
    expect(result).not.toContain('<script>');
  });

  it('AUTO-P5-05: normalizes legacy template code aliases TASK_ASSIGNED and CERTIFICATE_EXPIRING', () => {
    expect(templateEngine.normalizeTemplateCode('TASK_ASSIGNED')).toBe(
      'ENGINEER_TASK_ASSIGNMENT',
    );
    expect(templateEngine.normalizeTemplateCode('CERTIFICATE_EXPIRING')).toBe(
      'CERTIFICATE_EXPIRING_15',
    );
    expect(templateEngine.normalizeTemplateCode('INVOICE_GENERATED')).toBe(
      'INVOICE_GENERATED',
    );

    const catalogCodes = getDefaultTemplatesCatalog().map((t) => t.code);
    expect(catalogCodes).toContain('ENGINEER_TASK_ASSIGNMENT');
    expect(catalogCodes).toContain('CERTIFICATE_EXPIRING_15');
    expect(catalogCodes).toContain('CERTIFICATE_DELIVERY');
    expect(catalogCodes).toContain('CUSTOM_EMAIL');
  });

  it('AUTO-P5-06: renderPreview honors unsaved __draftTemplate fields without mutating stored templates', async () => {
    const preview = await templateEngine.renderPreview('QUOTATION_PROPOSAL', {
      client_name: 'Preview Client',
      quotation_number: 'QT-PREV-1',
      __draftTemplate: {
        subject: 'Custom Draft Subject for {{client_name}}',
        header_title: 'Draft Header Title',
        heading: 'Draft Heading Section',
        button_text: 'Open Proposal Now',
        button_url: 'https://globalsafetysolution.in/proposal/preview',
        accent_color: '#0f766e',
        header_bg_color: '#134e4a',
        preview_text: 'Draft preheader line',
      },
    });

    expect(preview.subject).toBe('Custom Draft Subject for Preview Client');
    expect(preview.html).toContain('Draft Header Title');
    expect(preview.html).toContain('Draft Heading Section');
    expect(preview.html).toContain('Open Proposal Now');
    expect(preview.html).toContain('#0f766e');
    expect(preview.html).toContain('Draft preheader line');
    expect(templateStore.size).toBe(0);
  });

  it('AUTO-P5-07: encrypts SMTP passwords on upsert, masks secrets on read/upsert, and decrypts in MailService', async () => {
    const saved = await emailManagementService.upsertSmtpConfig({
      host: 'smtp.hostinger.com',
      port: 465,
      secure: true,
      username: 'mailer@globalsafetysolution.in',
      password_encrypted: 'SuperSecretSmtpPass!2026',
      from_email: 'mailer@globalsafetysolution.in',
      from_name: 'GSS Mailer',
      is_active: true,
    });

    expect(saved.password_encrypted).toBe('••••••••••••');
    expect(smtpStore).toHaveLength(1);
    expect(smtpStore[0].password_encrypted).not.toBe('SuperSecretSmtpPass!2026');
    expect(decrypt(smtpStore[0].password_encrypted)).toBe(
      'SuperSecretSmtpPass!2026',
    );

    const updated = await emailManagementService.upsertSmtpConfig({
      host: 'smtp.gmail.com',
      port: 587,
      secure: false,
      username: 'mailer@globalsafetysolution.in',
      password_encrypted: '••••••••••••',
      from_email: 'mailer@globalsafetysolution.in',
      from_name: 'GSS Mailer',
      is_active: true,
    });

    expect(updated.password_encrypted).toBe('••••••••••••');
    expect(decrypt(smtpStore[0].password_encrypted)).toBe(
      'SuperSecretSmtpPass!2026',
    );

    const fetched = await emailManagementService.getSmtpConfig();
    expect(fetched.password_encrypted).toBe('••••••••••••');

    const mailService = new MailService(mockPrisma);
    await mailService.getTransporterAndConfig();

    expect(mockCreateTransport).toHaveBeenCalledWith(
      expect.objectContaining({
        host: 'smtp.gmail.com',
        auth: expect.objectContaining({
          user: 'mailer@globalsafetysolution.in',
          pass: 'SuperSecretSmtpPass!2026',
        }),
      }),
    );

    expect(decrypt(encrypt('roundtrip-test'))).toBe('roundtrip-test');

    // Gmail App Password spaces & accidental leading bullets should be stripped cleanly
    await emailManagementService.upsertSmtpConfig({
      host: ' smtp.gmail.com ',
      port: 587,
      username: ' mailer@globalsafetysolution.in ',
      password_encrypted: '••••••••••••abcd efgh ijkl mnop',
      sender_email: 'mailer@globalsafetysolution.in',
      sender_name: 'GSS Mailer',
      encryption_type: 'TLS',
      is_active: true,
    });
    expect(decrypt(smtpStore[0].password_encrypted)).toBe('abcdefghijklmnop');

    mockCreateTransport.mockReturnValueOnce({
      sendMail: jest.fn(),
      verify: jest.fn(async () => {
        throw new Error('Invalid login: 535-5.7.8 Username and Password not accepted');
      }),
    });
    await expect(mailService.verifyConnection()).rejects.toThrow(/App Password/);
  });

  it('AUTO-P5-08: supports customizing default templates, restoring factory defaults, and sending template test emails', async () => {
    const initialList = await emailManagementService.getEmailTemplates();
    const defaultClientWelcome = initialList.find(
      (t: any) => t.code === 'CLIENT_WELCOME',
    );
    expect(defaultClientWelcome).toBeDefined();

    const customized = await emailManagementService.updateEmailTemplate(
      defaultClientWelcome.id,
      {
        subject: 'Edited Welcome Subject',
        heading: 'Edited Heading',
        button_text: 'Go To Portal',
        accent_color: '#1d4ed8',
      },
    );

    expect(customized.is_default_customized).toBe(true);
    expect(customized.subject).toBe('Edited Welcome Subject');
    expect(customized.accent_color).toBe('#1d4ed8');

    await emailManagementService.sendTestEmailForTemplate(
      'CLIENT_WELCOME',
      'qa@globalsafetysolution.in',
      {
        client_name: 'QA Reviewer',
        setup_password_link: 'https://globalsafetysolution.in/setup?token=demo',
      },
    );

    expect(mockMailService.sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'qa@globalsafetysolution.in',
        subject: expect.stringContaining('[TEST]'),
        html: expect.stringContaining('Edited Heading'),
        text: expect.stringContaining('Edited Heading'),
      }),
    );

    const restored =
      await emailManagementService.restoreDefaultTemplate('CLIENT_WELCOME');
    expect(restored.is_default_customized).toBe(false);
    expect(restored.subject).toBe(defaultClientWelcome.subject);
    expect(restored.heading).toBe(defaultClientWelcome.heading);
  });

  it('AUTO-P5-09: EmailQueueService delivers both html and text MIME parts and persists body_text', async () => {
    const res = await templateEngine.sendTemplatedEmail({
      templateCode: 'TASK_ASSIGNED',
      to: 'engineer@globalsafetysolution.in',
      context: {
        engineer_name: 'Rohan',
        task_title: 'Crane Inspection',
        project_name: 'Plant B',
        due_date: '2026-12-10',
        task_url: 'https://globalsafetysolution.in/tasks/1',
      },
      module: 'TASKS',
    });

    expect(mockEmailQueue.enqueueEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        recipient: 'engineer@globalsafetysolution.in',
        bodyText: expect.stringContaining('Crane Inspection'),
      }),
    );
    expect(emailLogStore).toHaveLength(1);
    expect(emailLogStore[0].body_text).toContain('Crane Inspection');

    const queueService = new EmailQueueService(mockPrisma, mockMailService);
    await queueService.processSingleEmail(res.logId);

    expect(mockMailService.sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'engineer@globalsafetysolution.in',
        html: expect.stringContaining('Crane Inspection'),
        text: expect.stringContaining('Crane Inspection'),
      }),
    );
  });

  it('AUTO-P5-10: enforces MANAGE_SYSTEM permissions across Phase 5 EmailManagementController endpoints', () => {
    const reflector = new Reflector();
    const methods = [
      EmailManagementController.prototype.upsertSmtpConfig,
      EmailManagementController.prototype.previewTemplate,
      EmailManagementController.prototype.restoreDefaultTemplate,
      EmailManagementController.prototype.sendTestEmailForTemplate,
      EmailManagementController.prototype.updateEmailTemplate,
    ];

    for (const method of methods) {
      expect(reflector.get<string[]>(PERMISSIONS_KEY, method)).toEqual([
        'MANAGE_SYSTEM',
      ]);
    }
  });

  it('PHASE2-01: getEmailLogs returns empty array instead of synthetic demo logs when email_logs table is empty', async () => {
    const emptyLogs = await emailManagementService.getEmailLogs();
    expect(emptyLogs).toEqual([]);
  });

  it('PHASE2-02: normalizeTemplateCode maps INSPECTION_SCHEDULED to SITE_VISIT_SCHEDULE and disabled rules skip EmailQueue', async () => {
    expect(templateEngine.normalizeTemplateCode('INSPECTION_SCHEDULED')).toBe(
      'SITE_VISIT_SCHEDULE',
    );

    notificationRuleStore.set('SITE_VISIT_SCHEDULE', {
      id: 'rule-2',
      event_name: 'SITE_VISIT_SCHEDULE',
      is_email_enabled: false,
    });

    const realQueue = new EmailQueueService(mockPrisma, mockMailService);
    const engineWithRealQueue = new TemplateEngineService(
      mockPrisma,
      mockMailService,
      realQueue,
      {} as any,
      { enqueueNotification: jest.fn() } as any,
    );

    const res = await engineWithRealQueue.sendTemplatedEmail({
      templateCode: 'INSPECTION_SCHEDULED',
      to: 'client@realcustomer.test',
      context: { client_name: 'Real Client' },
      module: 'INSPECTIONS',
    });

    expect(res.status).toBe('SKIPPED_DISABLED');
    expect(emailLogStore).toHaveLength(0);
    expect(mockMailService.sendMail).not.toHaveBeenCalled();
  });

  it('PHASE2-03: sendTemplatedEmail honors subjectOverride and ClientsService.sendCustomEmail respects disabled CUSTOM_EMAIL rule', async () => {
    mockPrisma.client.findUnique = jest.fn(async () => ({
      id: 'client-1',
      name: 'Client Org',
      email: 'contact@clientorg.test',
    }));

    notificationRuleStore.set('CUSTOM_EMAIL', {
      id: 'rule-11',
      event_name: 'CUSTOM_EMAIL',
      is_email_enabled: false,
    });

    const realQueue = new EmailQueueService(mockPrisma, mockMailService);
    const engineWithRealQueue = new TemplateEngineService(
      mockPrisma,
      mockMailService,
      realQueue,
      {} as any,
      { enqueueNotification: jest.fn() } as any,
    );
    const clientsService = new ClientsService(
      mockPrisma,
      engineWithRealQueue,
      mockMailService,
      { enqueueNotification: jest.fn() } as any,
    );

    const skippedRes = await clientsService.sendCustomEmail(
      'client-1',
      'contact@clientorg.test',
      'Custom Subject Line',
      'Hello team',
    );
    expect(skippedRes.result.status).toBe('SKIPPED_DISABLED');
    expect(emailLogStore).toHaveLength(0);

    notificationRuleStore.set('CUSTOM_EMAIL', {
      id: 'rule-11',
      event_name: 'CUSTOM_EMAIL',
      is_email_enabled: true,
    });

    const sentRes = await clientsService.sendCustomEmail(
      'client-1',
      'contact@clientorg.test',
      'Custom Subject Line',
      'Hello team',
    );
    expect(sentRes.success).toBe(true);
    expect(emailLogStore).toHaveLength(1);
    expect(emailLogStore[0].subject).toBe('Custom Subject Line');
    expect(emailLogStore[0].template_code).toBe('CUSTOM_EMAIL');
  });
});
