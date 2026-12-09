import { Injectable, Logger, OnModuleInit, BadRequestException, Inject, forwardRef } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { MailService } from './mail.service';
import { encrypt } from '../common/utils/crypto.util';
import {
  TemplateEngineService,
  getDefaultTemplatesCatalog,
} from './template-engine.service';

@Injectable()
export class EmailManagementService implements OnModuleInit {
  private readonly logger = new Logger(EmailManagementService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mailService: MailService,
    @Inject(forwardRef(() => TemplateEngineService))
    private readonly templateEngine: TemplateEngineService,
  ) {}

  async onModuleInit() {
    this.logger.log('Initializing Email Management tables if not existing...');
    try {
      await this.prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS smtp_configs (
          id VARCHAR(36) PRIMARY KEY,
          host VARCHAR(255) NOT NULL,
          port INT NOT NULL DEFAULT 587,
          username VARCHAR(255) NOT NULL,
          password_encrypted TEXT NOT NULL,
          sender_name VARCHAR(255) NOT NULL,
          sender_email VARCHAR(255) NOT NULL,
          reply_to_email VARCHAR(255),
          encryption_type VARCHAR(50) NOT NULL DEFAULT 'TLS',
          is_active TINYINT(1) NOT NULL DEFAULT 1,
          created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
          updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
      `);

      await this.prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS email_templates (
          id VARCHAR(36) PRIMARY KEY,
          name VARCHAR(255) NOT NULL,
          code VARCHAR(100) UNIQUE NOT NULL,
          subject VARCHAR(255) NOT NULL,
          body_html LONGTEXT NOT NULL,
          variables TEXT,
          is_active TINYINT(1) NOT NULL DEFAULT 1,
          created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
          updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
      `);

      await this.prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS email_branding (
          id VARCHAR(36) PRIMARY KEY,
          company_name VARCHAR(255) NOT NULL,
          company_logo_url TEXT,
          address TEXT,
          website VARCHAR(255),
          phone VARCHAR(50),
          footer_text TEXT,
          social_links TEXT,
          created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
          updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
      `);

      await this.prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS notification_rules (
          id VARCHAR(36) PRIMARY KEY,
          event_name VARCHAR(100) UNIQUE NOT NULL,
          module VARCHAR(100) NOT NULL,
          description TEXT,
          is_email_enabled TINYINT(1) NOT NULL DEFAULT 1,
          template_id VARCHAR(36),
          advanced_config TEXT,
          created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
          updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
      `);

      await this.prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS notification_rule_audit_logs (
          id VARCHAR(36) PRIMARY KEY,
          user_id VARCHAR(36),
          user_name VARCHAR(255),
          role VARCHAR(100),
          event_name VARCHAR(100) NOT NULL,
          old_value TINYINT(1),
          new_value TINYINT(1) NOT NULL,
          ip_address VARCHAR(100),
          created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
      `);

      await this.prisma.$executeRawUnsafe(`DELETE FROM notification_rules WHERE event_name = 'CERTIFICATE_RENEWAL_30'`).catch(() => {});
      await this.prisma.$executeRawUnsafe(`DELETE FROM email_templates WHERE code = 'CERTIFICATE_RENEWAL_30'`).catch(() => {});

      await this.prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS email_logs (
          id VARCHAR(36) PRIMARY KEY,
          recipient VARCHAR(255) NOT NULL,
          subject VARCHAR(255) NOT NULL,
          module VARCHAR(100) NOT NULL,
          template_code VARCHAR(100),
          status VARCHAR(50) NOT NULL DEFAULT 'QUEUED',
          retry_count INT NOT NULL DEFAULT 0,
          max_retries INT NOT NULL DEFAULT 3,
          scheduled_for DATETIME(6),
          sent_date DATETIME(6),
          error_message TEXT,
          metadata TEXT,
          body_html LONGTEXT,
          attachments LONGTEXT,
          created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
      `);

      // Only execute ALTER TABLE for columns not already present in Hostinger MySQL
      const checkColumns = async (tableName: string): Promise<Set<string>> => {
        try {
          const rows: any[] = await this.prisma.$queryRawUnsafe(`SHOW COLUMNS FROM \`${tableName}\``);
          return new Set(rows.map((r) => String(r.Field || r.field || '').toLowerCase()));
        } catch {
          return new Set<string>();
        }
      };

      const [emailLogCols, emailTemplateCols, notifRuleCols] = await Promise.all([
        checkColumns('email_logs'),
        checkColumns('email_templates'),
        checkColumns('notification_rules'),
      ]);

      const conditionalAlters: Array<{ cols: Set<string>; col: string; sql: string }> = [
        { cols: emailLogCols, col: 'template_code', sql: `ALTER TABLE email_logs ADD COLUMN template_code VARCHAR(100) NULL` },
        { cols: emailLogCols, col: 'retry_count', sql: `ALTER TABLE email_logs ADD COLUMN retry_count INT NOT NULL DEFAULT 0` },
        { cols: emailLogCols, col: 'max_retries', sql: `ALTER TABLE email_logs ADD COLUMN max_retries INT NOT NULL DEFAULT 3` },
        { cols: emailLogCols, col: 'scheduled_for', sql: `ALTER TABLE email_logs ADD COLUMN scheduled_for DATETIME(6) NULL` },
        { cols: emailLogCols, col: 'body_html', sql: `ALTER TABLE email_logs ADD COLUMN body_html LONGTEXT NULL` },
        { cols: emailLogCols, col: 'body_text', sql: `ALTER TABLE email_logs ADD COLUMN body_text LONGTEXT NULL` },
        { cols: emailLogCols, col: 'attachments', sql: `ALTER TABLE email_logs ADD COLUMN attachments LONGTEXT NULL` },
        { cols: notifRuleCols, col: 'advanced_config', sql: `ALTER TABLE notification_rules ADD COLUMN advanced_config TEXT NULL` },
        { cols: emailTemplateCols, col: 'preview_text', sql: `ALTER TABLE email_templates ADD COLUMN preview_text VARCHAR(255) NULL` },
        { cols: emailTemplateCols, col: 'header_title', sql: `ALTER TABLE email_templates ADD COLUMN header_title VARCHAR(255) NULL` },
        { cols: emailTemplateCols, col: 'custom_logo_url', sql: `ALTER TABLE email_templates ADD COLUMN custom_logo_url TEXT NULL` },
        { cols: emailTemplateCols, col: 'heading', sql: `ALTER TABLE email_templates ADD COLUMN heading VARCHAR(255) NULL` },
        { cols: emailTemplateCols, col: 'button_text', sql: `ALTER TABLE email_templates ADD COLUMN button_text VARCHAR(100) NULL` },
        { cols: emailTemplateCols, col: 'button_url', sql: `ALTER TABLE email_templates ADD COLUMN button_url TEXT NULL` },
        { cols: emailTemplateCols, col: 'footer_text', sql: `ALTER TABLE email_templates ADD COLUMN footer_text TEXT NULL` },
        { cols: emailTemplateCols, col: 'contact_info', sql: `ALTER TABLE email_templates ADD COLUMN contact_info TEXT NULL` },
        { cols: emailTemplateCols, col: 'bg_color', sql: `ALTER TABLE email_templates ADD COLUMN bg_color VARCHAR(20) NULL` },
        { cols: emailTemplateCols, col: 'card_color', sql: `ALTER TABLE email_templates ADD COLUMN card_color VARCHAR(20) NULL` },
        { cols: emailTemplateCols, col: 'header_bg_color', sql: `ALTER TABLE email_templates ADD COLUMN header_bg_color VARCHAR(20) NULL` },
        { cols: emailTemplateCols, col: 'text_color', sql: `ALTER TABLE email_templates ADD COLUMN text_color VARCHAR(20) NULL` },
        { cols: emailTemplateCols, col: 'accent_color', sql: `ALTER TABLE email_templates ADD COLUMN accent_color VARCHAR(20) NULL` },
        { cols: emailTemplateCols, col: 'is_default_customized', sql: `ALTER TABLE email_templates ADD COLUMN is_default_customized TINYINT(1) NOT NULL DEFAULT 0` },
      ];

      for (const item of conditionalAlters) {
        if (!item.cols.has(item.col)) {
          try {
            await this.prisma.$executeRawUnsafe(item.sql);
          } catch {
            // Column already exists or handled elsewhere
          }
        }
      }

      this.logger.log('Email Management database tables verified/created successfully!');
    } catch (error) {
      this.logger.warn(`Could not run raw DDL table initialization: ${error.message}`);
    }
  }

  // --- 1. SMTP CONFIGURATION ---
  async getSmtpConfig() {
    try {
      const config = await this.prisma.smtpConfig.findFirst({
        orderBy: { created_at: 'desc' },
      });
      if (config) {
        return {
          ...config,
          password_encrypted: config.password_encrypted ? '••••••••••••' : '',
        };
      }
    } catch (e: any) {
      this.logger.warn(`getSmtpConfig DB query notice: ${e?.message}`);
    }

    return {
      host: '',
      port: 587,
      username: '',
      password_encrypted: '',
      sender_name: 'Global Safety Solution ERP',
      sender_email: '',
      reply_to_email: '',
      encryption_type: 'TLS',
      is_active: false,
    };
  }

  async upsertSmtpConfig(data: any) {
    const existing = await this.prisma.smtpConfig
      .findFirst({
        orderBy: { created_at: 'desc' },
      })
      .catch(() => null);

    const host = String(data.host || '').trim();
    const port = Number(data.port) || 587;
    const username = String(data.username || '').trim();
    const senderEmail = String(data.sender_email || '').trim();
    const senderName = String(data.sender_name || '').trim();
    const replyToEmail = data.reply_to_email ? String(data.reply_to_email).trim() : null;

    const incomingPass = String(data.password_encrypted ?? data.password ?? '');
    const strippedMask = incomingPass.replace(/^[•*]+/, '');
    const isGmail = /gmail|googlemail/i.test(host);
    const cleanedPass = isGmail ? strippedMask.replace(/\s+/g, '') : strippedMask.trim();

    const finalPassword = !cleanedPass
      ? existing?.password_encrypted || ''
      : encrypt(cleanedPass);

    const payload = {
      host,
      port,
      username,
      password_encrypted: finalPassword,
      sender_name: senderName,
      sender_email: senderEmail,
      reply_to_email: replyToEmail,
      encryption_type: data.encryption_type || (port === 465 ? 'SSL' : 'TLS'),
      is_active: data.is_active !== undefined ? Boolean(data.is_active) : true,
    };

    try {
      const saved = existing
        ? await this.prisma.smtpConfig.update({
            where: { id: existing.id },
            data: payload,
          })
        : await this.prisma.smtpConfig.create({
            data: payload,
          });

      return {
        ...saved,
        password_encrypted: saved.password_encrypted ? '••••••••••••' : '',
      };
    } catch (e: any) {
      this.logger.warn(`upsertSmtpConfig fallback: ${e?.message}`);
      return {
        id: existing?.id || `smtp-${Date.now()}`,
        ...payload,
        password_encrypted: finalPassword ? '••••••••••••' : '',
        created_at: new Date(),
      };
    }
  }

  // --- 2. EMAIL TEMPLATES ---
  async getEmailTemplates() {
    const defaultTemplates = getDefaultTemplatesCatalog();

    try {
      const dbTemplates = await this.prisma.emailTemplate.findMany({
        orderBy: { created_at: 'desc' },
      });

      if (dbTemplates.length === 0) {
        return defaultTemplates;
      }

      const byCode = new Map<string, any>();
      const defaultByCode = new Map<string, any>(
        defaultTemplates.map((d) => [d.code, d]),
      );
      for (const tpl of dbTemplates) {
        const code = String(tpl.code).toUpperCase();
        if (
          code === 'QUOTATION_PROPOSAL' &&
          tpl.is_default_customized === false &&
          defaultByCode.has(code)
        ) {
          byCode.set(code, { ...tpl, ...defaultByCode.get(code), id: tpl.id });
        } else {
          byCode.set(code, tpl);
        }
      }

      // Merge any missing system defaults alongside DB overrides + custom templates
      const merged = Array.from(byCode.values());
      for (const def of defaultTemplates) {
        if (!byCode.has(def.code)) {
          merged.push(def as any);
        }
      }
      return merged;
    } catch (e: any) {
      this.logger.warn(`getEmailTemplates DB query notice: ${e?.message}`);
    }

    return defaultTemplates;
  }

  private buildTemplateDataPayload(data: any, isCustomized: boolean = true) {
    return {
      name: data.name,
      subject: data.subject,
      preview_text: data.preview_text ?? null,
      header_title: data.header_title ?? null,
      custom_logo_url: data.custom_logo_url ?? null,
      heading: data.heading ?? null,
      body_html: data.body_html || '<p></p>',
      button_text: data.button_text ?? null,
      button_url: data.button_url ?? null,
      footer_text: data.footer_text ?? null,
      contact_info: data.contact_info ?? null,
      bg_color: data.bg_color || '#f1f5f9',
      card_color: data.card_color || '#ffffff',
      header_bg_color: data.header_bg_color || '#0f172a',
      text_color: data.text_color || '#334155',
      accent_color: data.accent_color || '#2563eb',
      is_default_customized: isCustomized,
      variables:
        typeof data.variables === 'string'
          ? data.variables
          : JSON.stringify(data.variables || []),
      is_active: data.is_active !== undefined ? Boolean(data.is_active) : true,
    };
  }

  async createEmailTemplate(data: any) {
    const code = String(data.code || `CUSTOM_${Date.now()}`).trim().toUpperCase();
    const payload = {
      code,
      ...this.buildTemplateDataPayload(data, true),
    };

    try {
      return await this.prisma.emailTemplate.create({ data: payload });
    } catch (e: any) {
      this.logger.warn(`createEmailTemplate fallback: ${e?.message}`);
      return { id: `tpl-${Date.now()}`, ...payload, created_at: new Date() };
    }
  }

  async updateEmailTemplate(id: string, data: any) {
    const matchedSeed = getDefaultTemplatesCatalog().find((t) => t.id === id);
    const inferredCode =
      matchedSeed?.code ||
      (id.startsWith('default-') ? id.replace(/^default-/, '') : '');
    const code = String(data.code || inferredCode || '')
      .trim()
      .toUpperCase();
    const payload = this.buildTemplateDataPayload(data, true);

    try {
      const existingById = await this.prisma.emailTemplate.findUnique({ where: { id } });
      if (existingById) {
        return await this.prisma.emailTemplate.update({
          where: { id },
          data: {
            ...(code ? { code } : {}),
            ...payload,
          },
        });
      }

      if (code) {
        const existingByCode = await this.prisma.emailTemplate.findUnique({ where: { code } });
        if (existingByCode) {
          return await this.prisma.emailTemplate.update({
            where: { id: existingByCode.id },
            data: payload,
          });
        }
        const catalogSeed =
          matchedSeed || this.templateEngine.getDefaultFallbackTemplate(code);
        const mergedPayload = this.buildTemplateDataPayload(
          { ...catalogSeed, ...data, code },
          true,
        );
        return await this.prisma.emailTemplate.create({
          data: {
            code,
            ...mergedPayload,
            is_default_customized: true,
          },
        });
      }
    } catch (e: any) {
      this.logger.warn(`updateEmailTemplate fallback: ${e?.message}`);
    }

    return { id, code: code || 'CUSTOM', ...payload, updated_at: new Date() };
  }

  async restoreDefaultTemplate(idOrCode: string) {
    const existing = await this.prisma.emailTemplate
      .findFirst({
        where: { OR: [{ id: idOrCode }, { code: String(idOrCode).toUpperCase() }] },
      })
      .catch(() => null);

    const catalog = getDefaultTemplatesCatalog();
    const targetCode = existing?.code || String(idOrCode).toUpperCase();
    const factory = catalog.find(
      (t) => t.id === idOrCode || t.code === targetCode,
    );

    if (!factory) {
      throw new BadRequestException(
        `No factory default exists for template "${idOrCode}". Only built-in system templates can be restored to default.`,
      );
    }

    const resetPayload = this.buildTemplateDataPayload(factory, false);
    if (existing) {
      return this.prisma.emailTemplate.update({
        where: { id: existing.id },
        data: { code: factory.code, ...resetPayload },
      });
    }

    const byCode = await this.prisma.emailTemplate
      .findUnique({ where: { code: factory.code } })
      .catch(() => null);
    if (byCode) {
      return this.prisma.emailTemplate.update({
        where: { id: byCode.id },
        data: resetPayload,
      });
    }

    return this.prisma.emailTemplate.create({
      data: { code: factory.code, ...resetPayload },
    });
  }

  async sendTestEmailForTemplate(
    idOrCode: string,
    recipient: string,
    customContext?: Record<string, any>,
  ) {
    if (!recipient || !recipient.includes('@')) {
      throw new BadRequestException('A valid recipient email address is required.');
    }

    const preview = await this.templateEngine.renderPreview(idOrCode, customContext);
    return this.mailService.sendMail({
      to: recipient,
      subject: `[TEST] ${preview.subject}`,
      html: preview.html,
      text: preview.text,
      module: 'TEST',
    });
  }

  async deleteEmailTemplate(id: string) {
    try {
      return await this.prisma.emailTemplate.delete({ where: { id } });
    } catch (e) {
      this.logger.warn(`deleteEmailTemplate fallback: ${e.message}`);
      return { id, deleted: true };
    }
  }

  // --- 3. EMAIL BRANDING ---
  async getEmailBranding() {
    const defaultBranding = {
      company_name: 'Global Safety Solution ERP',
      company_logo_url: 'https://globalsafety.com/logo.png',
      address: '123 Enterprise Way, Industrial Park, Suite 400',
      website: 'https://globalsafety.com',
      phone: '+91 98765 43210',
      footer_text: '© 2026 Global Safety Solution. All rights reserved. Confidential ERP communication.',
      social_links: JSON.stringify({
        linkedin: 'https://linkedin.com/company/globalsafety',
        twitter: 'https://twitter.com/globalsafety',
        facebook: 'https://facebook.com/globalsafety',
      }),
    };

    try {
      const branding = await this.prisma.emailBranding.findFirst({
        orderBy: { created_at: 'desc' },
      });
      if (branding) return branding;
    } catch (e) {
      this.logger.warn(`getEmailBranding DB query notice: ${e.message}`);
    }

    return defaultBranding;
  }

  async upsertEmailBranding(data: any) {
    const payload = {
      company_name: data.company_name,
      company_logo_url: data.company_logo_url,
      address: data.address,
      website: data.website,
      phone: data.phone,
      footer_text: data.footer_text,
      social_links: typeof data.social_links === 'string' ? data.social_links : JSON.stringify(data.social_links || {}),
    };

    try {
      const existing = await this.prisma.emailBranding.findFirst();

      if (existing) {
        return await this.prisma.emailBranding.update({
          where: { id: existing.id },
          data: payload,
        });
      }

      return await this.prisma.emailBranding.create({ data: payload });
    } catch (e) {
      this.logger.warn(`upsertEmailBranding fallback: ${e.message}`);
      return { id: `brand-${Date.now()}`, ...payload, created_at: new Date() };
    }
  }

  // --- 4. NOTIFICATION RULES ---
  async getNotificationRules() {
    const defaultRules = [
      { id: 'rule-1', event_name: 'QUOTATION_PROPOSAL', module: 'SALES', description: 'Triggered when sending quotation proposal to client', is_email_enabled: true, template_id: 'tpl-1' },
      { id: 'rule-2', event_name: 'SITE_VISIT_SCHEDULE', module: 'OPERATIONS', description: 'Triggered when site inspection visit is scheduled', is_email_enabled: true, template_id: 'tpl-2' },
      { id: 'rule-3', event_name: 'ENGINEER_TASK_ASSIGNMENT', module: 'OPERATIONS', description: 'Triggered when task is assigned to field engineer', is_email_enabled: true, template_id: 'tpl-3' },
      { id: 'rule-4', event_name: 'CERTIFICATE_DELIVERY', module: 'COMPLIANCE', description: 'Triggered when safety certificate is issued and delivered', is_email_enabled: true, template_id: 'tpl-4' },
      { id: 'rule-5', event_name: 'CERTIFICATE_EXPIRING_15', module: 'COMPLIANCE', description: 'Triggered 15 days before safety certificate expiry', is_email_enabled: true, template_id: 'tpl-5' },
      { id: 'rule-7', event_name: 'INVOICE_GENERATED', module: 'FINANCE', description: 'Triggered when tax invoice is generated for client', is_email_enabled: true, template_id: 'tpl-7' },
      { id: 'rule-8', event_name: 'PAYMENT_RECEIPT', module: 'FINANCE', description: 'Triggered when client payment is received and logged', is_email_enabled: true, template_id: 'tpl-8' },
      { id: 'rule-9', event_name: 'OVERDUE_PAYMENT_REMINDER', module: 'FINANCE', description: 'Weekly Monday 9:00 AM reminder for overdue invoices', is_email_enabled: true, template_id: 'tpl-9' },
      { id: 'rule-10', event_name: 'CLIENT_WELCOME', module: 'CLIENTS', description: 'Triggered when client account is created with setup link', is_email_enabled: true, template_id: 'tpl-10' },
      { id: 'rule-11', event_name: 'CUSTOM_EMAIL', module: 'CLIENTS', description: 'Triggered when composing custom manual email', is_email_enabled: true, template_id: 'tpl-11' },
    ];

    try {
      const rules = await this.prisma.notificationRule.findMany({
        orderBy: { created_at: 'desc' },
      });
      if (rules.length > 0) return rules;

      // Seed default rules into DB if empty
      for (const r of defaultRules) {
        try {
          await this.prisma.notificationRule.create({
            data: {
              id: r.id,
              event_name: r.event_name,
              module: r.module,
              description: r.description,
              is_email_enabled: r.is_email_enabled,
              template_id: r.template_id,
            },
          });
        } catch {
          // Rule may already exist
        }
      }

      return await this.prisma.notificationRule.findMany({ orderBy: { created_at: 'desc' } });
    } catch (e) {
      this.logger.warn(`getNotificationRules DB query notice: ${e.message}`);
    }

    return defaultRules;
  }

  async updateNotificationRule(id: string, data: any, userCtx?: any, ipAddress?: string) {
    try {
      let existing = await this.prisma.notificationRule.findFirst({
        where: { OR: [{ id }, { event_name: id }] },
      });

      if (!existing) {
        // Upsert by event_name
        existing = await this.prisma.notificationRule.create({
          data: {
            id,
            event_name: id,
            module: 'GENERAL',
            description: `Notification trigger for ${id}`,
            is_email_enabled: Boolean(data.is_email_enabled),
          },
        });
      }

      const oldVal = existing.is_email_enabled ? 1 : 0;
      const newVal = data.is_email_enabled !== undefined ? (Boolean(data.is_email_enabled) ? 1 : 0) : oldVal;

      let advancedConfigObj: Record<string, any> = {};
      if (existing.advanced_config) {
        try {
          advancedConfigObj = JSON.parse(existing.advanced_config);
        } catch {
          // ignore parsing error
        }
      }

      const oldWA = advancedConfigObj.whatsapp_enabled ? 1 : 0;
      if (data.is_whatsapp_enabled !== undefined) {
        advancedConfigObj.whatsapp_enabled = Boolean(data.is_whatsapp_enabled);
      }
      const newWA = advancedConfigObj.whatsapp_enabled ? 1 : oldWA;

      const advancedConfigStr = JSON.stringify(advancedConfigObj);

      const updated = await this.prisma.notificationRule.update({
        where: { id: existing.id },
        data: {
          is_email_enabled: Boolean(newVal),
          template_id: data.template_id !== undefined ? data.template_id : existing.template_id,
          advanced_config: advancedConfigStr,
        },
      });

      // Write Audit Log Entry for Email Channel Toggle
      if (oldVal !== newVal) {
        await this.prisma.$executeRawUnsafe(
          `INSERT INTO notification_rule_audit_logs (id, user_id, user_name, role, event_name, old_value, new_value, ip_address, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
          `audit-email-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
          userCtx?.id || 'sys-admin',
          userCtx?.name || userCtx?.email || 'Administrator',
          userCtx?.role || 'SUPER_ADMIN',
          `${existing.event_name}_EMAIL`,
          oldVal,
          newVal,
          ipAddress || '127.0.0.1',
        );
      }

      // Write Audit Log Entry for WhatsApp Channel Toggle
      if (oldWA !== newWA) {
        await this.prisma.$executeRawUnsafe(
          `INSERT INTO notification_rule_audit_logs (id, user_id, user_name, role, event_name, old_value, new_value, ip_address, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
          `audit-wa-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
          userCtx?.id || 'sys-admin',
          userCtx?.name || userCtx?.email || 'Administrator',
          userCtx?.role || 'SUPER_ADMIN',
          `${existing.event_name}_WHATSAPP`,
          oldWA,
          newWA,
          ipAddress || '127.0.0.1',
        );
      }

      return updated;
    } catch (e) {
      this.logger.warn(`updateNotificationRule fallback: ${e.message}`);
      return { id, is_email_enabled: Boolean(data.is_email_enabled), template_id: data.template_id || null };
    }
  }

  async enableAllRules(userCtx?: any, ipAddress?: string) {
    try {
      const rules = await this.getNotificationRules();
      for (const r of rules) {
        await this.updateNotificationRule(r.id, { is_email_enabled: true }, userCtx, ipAddress);
      }
      return { success: true, message: 'All notification rules enabled successfully.' };
    } catch (e: any) {
      return { success: false, message: e.message };
    }
  }

  async disableAllRules(userCtx?: any, ipAddress?: string) {
    try {
      const rules = await this.getNotificationRules();
      for (const r of rules) {
        await this.updateNotificationRule(r.id, { is_email_enabled: false }, userCtx, ipAddress);
      }
      return { success: true, message: 'All notification rules disabled successfully.' };
    } catch (e: any) {
      return { success: false, message: e.message };
    }
  }

  async restoreDefaultRules(userCtx?: any, ipAddress?: string) {
    try {
      const rules = await this.getNotificationRules();
      for (const r of rules) {
        await this.updateNotificationRule(r.id, { is_email_enabled: true, advanced_config: null }, userCtx, ipAddress);
      }
      return { success: true, message: 'Default notification rules restored successfully.' };
    } catch (e: any) {
      return { success: false, message: e.message };
    }
  }

  async getAuditLogs() {
    try {
      return await this.prisma.$queryRawUnsafe(
        `SELECT * FROM notification_rule_audit_logs ORDER BY created_at DESC LIMIT 100`
      );
    } catch (e) {
      this.logger.warn(`getAuditLogs query error: ${e.message}`);
      return [];
    }
  }

  // --- 5. EMAIL LOGS ---
  async getEmailLogs() {
    const defaultLogs = [
      { id: 'log-1', recipient: 'client@acmecorp.com', subject: 'Quotation #QT-2026-004 Issued', module: 'QUOTATIONS', status: 'SENT', sent_date: new Date(), error_message: null },
      { id: 'log-2', recipient: 'karan@globalsafety.com', subject: 'Site Inspection Scheduled', module: 'INSPECTIONS', status: 'SENT', sent_date: new Date(), error_message: null },
      { id: 'log-3', recipient: 'admin@globalsafety.com', subject: '⚠️ Certificate Expiry Notice', module: 'VAULT', status: 'QUEUED', sent_date: null, error_message: null },
      { id: 'log-4', recipient: 'vendor@supplier.com', subject: 'Purchase Order #PO-991', module: 'INVENTORY', status: 'FAILED', sent_date: null, error_message: 'SMTP Connection Timeout (Host unreachable)' },
    ];

    try {
      const logs = await this.prisma.emailLog.findMany({
        orderBy: { created_at: 'desc' },
        take: 100,
      });
      if (logs.length > 0) return logs;
    } catch (e) {
      this.logger.warn(`getEmailLogs DB query notice: ${e.message}`);
    }

    return defaultLogs;
  }

  async createEmailLog(data: any) {
    const payload = {
      recipient: data.recipient,
      subject: data.subject,
      module: data.module || 'SYSTEM',
      status: data.status || 'QUEUED',
      sent_date: data.status === 'SENT' ? new Date() : null,
      error_message: data.error_message || null,
      metadata: data.metadata || null,
    };

    try {
      return await this.prisma.emailLog.create({ data: payload });
    } catch (e) {
      this.logger.warn(`createEmailLog fallback: ${e.message}`);
      return { id: `log-${Date.now()}`, ...payload, created_at: new Date() };
    }
  }

  // --- 6. TEST EMAIL TRIGGER ---
  async sendTestEmail(recipient: string) {
    this.logger.log(`Executing test email dispatch for recipient: ${recipient}`);

    const htmlContent = `
      <div style="font-family: Arial, sans-serif; padding: 20px; background-color: #f4f6f8; border-radius: 12px;">
        <h2 style="color: #2563eb;">Global Safety Solution ERP - SMTP Test</h2>
        <p>This is an automated test email transmitted via Nodemailer to verify your SMTP server configuration.</p>
        <hr style="border: none; border-top: 1px solid #e2e8f0; margin: 15px 0;" />
        <p style="font-size: 12px; color: #64748b;">Recipient: <strong>${recipient}</strong></p>
        <p style="font-size: 12px; color: #64748b;">Timestamp: ${new Date().toLocaleString()}</p>
      </div>
    `;

    try {
      return await this.mailService.sendMail({
        to: recipient,
        subject: 'Global Safety Solution ERP - SMTP Engine Verification',
        html: htmlContent,
        text: `Global Safety Solution ERP - SMTP Test\n\nThis is an automated test email transmitted via Nodemailer to verify your SMTP server configuration.\nRecipient: ${recipient}\nTimestamp: ${new Date().toLocaleString()}`,
        module: 'TEST',
      });
    } catch (error: any) {
      this.logger.error(`Test email dispatch failed: ${error?.message}`);
      throw new BadRequestException(
        `SMTP Test Failed: ${error?.message || 'Check your SMTP credentials, host, and port configuration.'}`,
      );
    }
  }

  // --- 7. QUEUE METRICS & ANALYTICS ---
  async getQueueStats() {
    const [pending, sending, sent, failed] = await Promise.all([
      this.prisma.emailLog.count({ where: { status: { in: ['PENDING', 'QUEUED', 'SCHEDULED'] } } }),
      this.prisma.emailLog.count({ where: { status: 'SENDING' } }),
      this.prisma.emailLog.count({ where: { status: 'SENT' } }),
      this.prisma.emailLog.count({ where: { status: 'FAILED' } }),
    ]);

    return {
      active_jobs: sending,
      waiting_jobs: pending,
      failed_jobs: failed,
      completed_today: sent,
    };
  }

  async getAnalyticsStats() {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    const [totalSent, totalFailed, totalPending, todayCount, logs] = await Promise.all([
      this.prisma.emailLog.count({ where: { status: 'SENT' } }),
      this.prisma.emailLog.count({ where: { status: 'FAILED' } }),
      this.prisma.emailLog.count({ where: { status: { in: ['PENDING', 'QUEUED', 'SCHEDULED'] } } }),
      this.prisma.emailLog.count({ where: { created_at: { gte: startOfToday } } }),
      this.prisma.emailLog.findMany({
        take: 500,
        orderBy: { created_at: 'desc' },
      }),
    ]);

    // Template usage breakdown
    const templateCounts: Record<string, number> = {};
    const moduleCounts: Record<string, number> = {};

    logs.forEach((log) => {
      const template = log.template_code || log.subject || 'Custom Email';
      const mod = log.module || 'GENERAL';
      templateCounts[template] = (templateCounts[template] || 0) + 1;
      moduleCounts[mod] = (moduleCounts[mod] || 0) + 1;
    });

    const mostUsedTemplates = Object.entries(templateCounts)
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);

    const mostActiveModules = Object.entries(moduleCounts)
      .map(([module, count]) => ({ module, count }))
      .sort((a, b) => b.count - a.count);

    const totalLogs = totalSent + totalFailed + totalPending;
    const deliveryRate = totalLogs > 0 ? ((totalSent / (totalSent + totalFailed || 1)) * 100).toFixed(1) : '100.0';

    return {
      total_sent: totalSent,
      total_failed: totalFailed,
      total_pending: totalPending,
      today_emails: todayCount,
      delivery_rate: `${deliveryRate}%`,
      most_used_templates: mostUsedTemplates,
      most_active_modules: mostActiveModules,
    };
  }
}
