import { Injectable, Logger, Inject, forwardRef } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { MailService } from './mail.service';
import { EmailQueueService } from './email-queue.service';
import { WhatsAppNotificationService } from '../notifications/whatsapp-notification.service';
import { WhatsAppQueueService } from '../notifications/whatsapp-queue.service';

export interface SendTemplatedMailOptions {
  templateCode: string;
  to: string;
  context: Record<string, any>;
  attachments?: any[];
  module?: string;
  scheduledFor?: Date;
  subjectOverride?: string;
}

export interface DefaultEmailTemplateSeed {
  id: string;
  name: string;
  code: string;
  subject: string;
  preview_text: string;
  header_title: string;
  custom_logo_url: string;
  heading: string;
  body_html: string;
  button_text: string;
  button_url: string;
  footer_text: string;
  contact_info: string;
  bg_color: string;
  card_color: string;
  header_bg_color: string;
  text_color: string;
  accent_color: string;
  variables: string;
  is_active: boolean;
}

const RAW_HTML_KEYS = new Set([
  'inspection_summary',
  'installment_breakdown_html',
  'body_html',
  'custom_message',
]);

function escapeHtmlAttr(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function sanitizeHexColor(input: string | null | undefined, fallback: string): string {
  const clean = String(input || '').trim();
  return /^#[0-9a-fA-F]{3,8}$/.test(clean) ? clean : fallback;
}

export function sanitizePublicUrl(url: string | null | undefined): string {
  const clean = String(url || '').trim();
  if (!clean) return '';
  if (/^(javascript|vbscript|data):/i.test(clean)) return '';
  return clean;
}

export function checkGmailCompatibilityWarnings(
  template: any,
  branding: any,
): string[] {
  const warnings: string[] = [];
  const logoUrl = String(
    template?.custom_logo_url || branding?.company_logo_url || '',
  ).trim();

  if (logoUrl) {
    if (/^data:/i.test(logoUrl)) {
      warnings.push(
        'Logo uses a base64 data URI, which Gmail strips. Use a public HTTPS image URL.',
      );
    } else if (/localhost|127\.0\.0\.1/i.test(logoUrl)) {
      warnings.push(
        'Logo points to localhost, which external Gmail recipients cannot load. Use a public HTTPS domain.',
      );
    } else if (logoUrl.startsWith('/')) {
      warnings.push(
        'Logo uses a relative path; set a full https:// URL so external email clients can display it.',
      );
    }
  }

  const buttonUrl = String(template?.button_url || '').trim();
  if (buttonUrl && /localhost|127\.0\.0\.1/i.test(buttonUrl)) {
    warnings.push(
      'CTA Button URL contains localhost — ensure FRONTEND_URL or a public https:// domain is used for live clients.',
    );
  }

  return warnings;
}

export function htmlToPlainText(html: string): string {
  if (!html) return '';
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h1|h2|h3|h4|tr|li|table)>/gi, '\n')
    .replace(/<td[^>]*>/gi, ' ')
    .replace(/<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, '$2 ($1)')
    .replace(/<[^>]*>?/gm, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function getDefaultTemplatesCatalog(): DefaultEmailTemplateSeed[] {
  const defaultFooter =
    'Copyright 2026 Global Safety Solution. All rights reserved. Confidential ERP communication.';
  const defaultContact = 'support@globalsafetysolution.in';

  return [
    {
      id: 'tpl-1',
      name: 'Quotation Proposal Email',
      code: 'QUOTATION_PROPOSAL',
      subject: 'Safety Solution Proposal #{{quotation_number}} for {{client_name}}',
      preview_text: 'Proposal #{{quotation_number}} ({{amount}}) is ready for review.',
      header_title: '{{company_name}}',
      custom_logo_url: '',
      heading: 'Safety Project Proposal',
      body_html:
        '<p style="margin:0 0 12px 0;">Dear <strong>{{client_name}}</strong>,</p>' +
        '<p style="margin:0 0 14px 0;">We are pleased to issue Quotation Proposal <strong>#{{quotation_number}}</strong> for your safety compliance project.</p>' +
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f8fafc;border-left:4px solid #2563eb;margin:16px 0;">' +
        '<tr><td style="padding:14px 16px;">' +
        '<p style="margin:0 0 4px 0;font-size:14px;color:#475569;">Quotation Ref: <strong>#{{quotation_number}}</strong></p>' +
        '<p style="margin:0;font-size:16px;color:#0f172a;font-weight:bold;">Total Amount: {{amount}}</p>' +
        '</td></tr></table>' +
        '<p style="margin:0 0 16px 0;">Please find the official proposal PDF attached for your review. Use the secure links below to review or accept this proposal online:</p>' +
        '<table role="presentation" border="0" cellspacing="0" cellpadding="0" style="margin:18px 0 8px 0;">' +
        '<tr>' +
        '<td align="center" bgcolor="#2563eb" style="background-color:#2563eb;border-radius:6px;padding:12px 22px;">' +
        '<a href="{{review_link}}" target="_blank" style="font-family:\'Segoe UI\',Arial,sans-serif;font-size:14px;font-weight:bold;color:#ffffff;text-decoration:none;display:inline-block;">Review Proposal</a>' +
        '</td>' +
        '<td width="12" style="width:12px;">&nbsp;</td>' +
        '<td align="center" bgcolor="#059669" style="background-color:#059669;border-radius:6px;padding:12px 22px;">' +
        '<a href="{{accept_link}}" target="_blank" style="font-family:\'Segoe UI\',Arial,sans-serif;font-size:14px;font-weight:bold;color:#ffffff;text-decoration:none;display:inline-block;">Accept Proposal</a>' +
        '</td>' +
        '</tr></table>',
      button_text: '',
      button_url: '',
      footer_text: defaultFooter,
      contact_info: defaultContact,
      bg_color: '#f1f5f9',
      card_color: '#ffffff',
      header_bg_color: '#0f172a',
      text_color: '#334155',
      accent_color: '#2563eb',
      variables: JSON.stringify([
        '{{client_name}}',
        '{{quotation_number}}',
        '{{amount}}',
        '{{review_link}}',
        '{{accept_link}}',
        '{{acceptance_link}}',
        '{{company_name}}',
      ]),
      is_active: true,
    },
    {
      id: 'tpl-2',
      name: 'Site Visit Schedule Email',
      code: 'SITE_VISIT_SCHEDULE',
      subject: 'Scheduled Site Visit Notice for {{client_name}}',
      preview_text: 'Inspection scheduled on {{scheduled_date}} at {{site_location}}.',
      header_title: '{{company_name}}',
      custom_logo_url: '',
      heading: 'Site Visit Schedule Notice',
      body_html:
        '<p style="margin:0 0 12px 0;">Dear <strong>{{client_name}}</strong>,</p>' +
        '<p style="margin:0 0 14px 0;">Our field safety team has scheduled an upcoming inspection visit to your premises.</p>' +
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f8fafc;border-left:4px solid #10b981;margin:16px 0;">' +
        '<tr><td style="padding:14px 16px;font-size:14px;color:#334155;">' +
        '<p style="margin:0 0 4px 0;">Visit Date: <strong>{{scheduled_date}}</strong></p>' +
        '<p style="margin:0 0 4px 0;">Assigned Inspector: <strong>{{engineer_name}}</strong></p>' +
        '<p style="margin:0;">Site Location: <strong>{{site_location}}</strong></p>' +
        '</td></tr></table>' +
        '<p style="margin:0;">Please ensure all equipment and relevant safety personnel are available.</p>',
      button_text: '',
      button_url: '',
      footer_text: defaultFooter,
      contact_info: defaultContact,
      bg_color: '#f1f5f9',
      card_color: '#ffffff',
      header_bg_color: '#0f172a',
      text_color: '#334155',
      accent_color: '#10b981',
      variables: JSON.stringify([
        '{{client_name}}',
        '{{scheduled_date}}',
        '{{engineer_name}}',
        '{{site_location}}',
        '{{company_name}}',
      ]),
      is_active: true,
    },
    {
      id: 'tpl-3',
      name: 'Engineer Task Assignment Email',
      code: 'ENGINEER_TASK_ASSIGNMENT',
      subject: 'New Field Task Assignment: {{task_title}}',
      preview_text: 'Task {{task_title}} assigned for {{project_name}}.',
      header_title: '{{company_name}}',
      custom_logo_url: '',
      heading: 'Field Task Assignment',
      body_html:
        '<p style="margin:0 0 12px 0;">Hello <strong>{{engineer_name}}</strong>,</p>' +
        '<p style="margin:0 0 14px 0;">You have been assigned a new technical task for project <strong>{{project_name}}</strong>.</p>' +
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f8fafc;border-left:4px solid #3b82f6;margin:16px 0;">' +
        '<tr><td style="padding:14px 16px;font-size:14px;color:#334155;">' +
        '<p style="margin:0 0 4px 0;">Task: <strong>{{task_title}}</strong></p>' +
        '<p style="margin:0 0 4px 0;">Target Due Date: <strong>{{due_date}}</strong></p>' +
        '<p style="margin:0;">Priority: <strong>{{priority}}</strong></p>' +
        '</td></tr></table>',
      button_text: '',
      button_url: '',
      footer_text: defaultFooter,
      contact_info: defaultContact,
      bg_color: '#f1f5f9',
      card_color: '#ffffff',
      header_bg_color: '#0f172a',
      text_color: '#334155',
      accent_color: '#3b82f6',
      variables: JSON.stringify([
        '{{engineer_name}}',
        '{{task_title}}',
        '{{project_name}}',
        '{{due_date}}',
        '{{priority}}',
      ]),
      is_active: true,
    },
    {
      id: 'tpl-4',
      name: 'Certificate Delivery Email',
      code: 'CERTIFICATE_DELIVERY',
      subject: 'Safety Certificate Issued: {{certificate_name}}',
      preview_text: 'Your safety certificate PDF is ready and attached.',
      header_title: '{{company_name}}',
      custom_logo_url: '',
      heading: 'Official Safety Certificate Issued',
      body_html:
        '<p style="margin:0 0 12px 0;">Dear <strong>{{client_name}}</strong>,</p>' +
        '<p style="margin:0 0 14px 0;">We are pleased to deliver your official Safety Audit &amp; Compliance Certificate <strong>{{certificate_name}}</strong>.</p>' +
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f8fafc;border-left:4px solid #10b981;margin:16px 0;">' +
        '<tr><td style="padding:14px 16px;font-size:14px;color:#334155;">' +
        '<p style="margin:0 0 4px 0;">Certificate: <strong>{{certificate_name}}</strong></p>' +
        '<p style="margin:0 0 4px 0;">Valid Until: <strong>{{expiry_date}}</strong></p>' +
        '{{inspection_summary}}' +
        '</td></tr></table>' +
        '<p style="margin:0;">The official signed certificate PDF is attached to this email.</p>',
      button_text: '',
      button_url: '',
      footer_text: defaultFooter,
      contact_info: defaultContact,
      bg_color: '#f1f5f9',
      card_color: '#ffffff',
      header_bg_color: '#0f172a',
      text_color: '#334155',
      accent_color: '#10b981',
      variables: JSON.stringify([
        '{{client_name}}',
        '{{certificate_name}}',
        '{{expiry_date}}',
        '{{inspection_summary}}',
      ]),
      is_active: true,
    },
    {
      id: 'tpl-5',
      name: 'Certificate Expiry Reminder (15 Days)',
      code: 'CERTIFICATE_EXPIRING_15',
      subject: 'Certificate Expiry Notice: {{certificate_name}}',
      preview_text: 'Compliance certificate {{certificate_name}} requires renewal by {{expiry_date}}.',
      header_title: '{{company_name}}',
      custom_logo_url: '',
      heading: 'Certificate Expiry Reminder',
      body_html:
        '<p style="margin:0 0 12px 0;">Dear <strong>{{client_name}}</strong>,</p>' +
        '<p style="margin:0 0 14px 0;">Your safety compliance certificate <strong>{{certificate_name}}</strong> is approaching expiry on <strong>{{expiry_date}}</strong>.</p>' +
        '<p style="margin:0;">Please contact our team to schedule your re-testing inspection and prevent any compliance lapse.</p>',
      button_text: '',
      button_url: '',
      footer_text: defaultFooter,
      contact_info: defaultContact,
      bg_color: '#f1f5f9',
      card_color: '#ffffff',
      header_bg_color: '#0f172a',
      text_color: '#334155',
      accent_color: '#d97706',
      variables: JSON.stringify([
        '{{client_name}}',
        '{{certificate_name}}',
        '{{expiry_date}}',
        '{{days_remaining}}',
      ]),
      is_active: true,
    },
    {
      id: 'tpl-7',
      name: 'Tax Invoice Email',
      code: 'INVOICE_GENERATED',
      subject: 'Tax Invoice #{{invoice_number}} from {{company_name}}',
      preview_text: 'Invoice #{{invoice_number}} for {{amount}} due on {{due_date}}.',
      header_title: '{{company_name}}',
      custom_logo_url: '',
      heading: 'Tax Invoice Issued',
      body_html:
        '<p style="margin:0 0 12px 0;">Dear <strong>{{client_name}}</strong>,</p>' +
        '<p style="margin:0 0 14px 0;">Please find attached Tax Invoice <strong>#{{invoice_number}}</strong> for your safety services.</p>' +
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f8fafc;border-left:4px solid #2563eb;margin:16px 0;">' +
        '<tr><td style="padding:14px 16px;font-size:14px;color:#334155;">' +
        '<p style="margin:0 0 4px 0;">Invoice Number: <strong>#{{invoice_number}}</strong></p>' +
        '<p style="margin:0 0 4px 0;font-size:16px;font-weight:bold;color:#0f172a;">Amount Due: {{amount}}</p>' +
        '<p style="margin:0;">Due Date: <strong>{{due_date}}</strong></p>' +
        '</td></tr></table>',
      button_text: '',
      button_url: '',
      footer_text: defaultFooter,
      contact_info: defaultContact,
      bg_color: '#f1f5f9',
      card_color: '#ffffff',
      header_bg_color: '#0f172a',
      text_color: '#334155',
      accent_color: '#2563eb',
      variables: JSON.stringify([
        '{{client_name}}',
        '{{invoice_number}}',
        '{{amount}}',
        '{{due_date}}',
        '{{company_name}}',
      ]),
      is_active: true,
    },
    {
      id: 'tpl-8',
      name: 'Payment Receipt Email',
      code: 'PAYMENT_RECEIPT',
      subject: 'Payment Confirmation Receipt for Invoice #{{invoice_number}}',
      preview_text: 'Payment of {{amount}} received for Invoice #{{invoice_number}}.',
      header_title: '{{company_name}}',
      custom_logo_url: '',
      heading: 'Payment Received - Thank You',
      body_html:
        '<p style="margin:0 0 12px 0;">Dear <strong>{{client_name}}</strong>,</p>' +
        '<p style="margin:0;">We have successfully received your payment of <strong>{{amount}}</strong> for Invoice <strong>#{{invoice_number}}</strong>.</p>',
      button_text: '',
      button_url: '',
      footer_text: defaultFooter,
      contact_info: defaultContact,
      bg_color: '#f1f5f9',
      card_color: '#ffffff',
      header_bg_color: '#0f172a',
      text_color: '#334155',
      accent_color: '#10b981',
      variables: JSON.stringify(['{{client_name}}', '{{invoice_number}}', '{{amount}}']),
      is_active: true,
    },
    {
      id: 'tpl-9',
      name: 'Overdue Payment Reminder',
      code: 'OVERDUE_PAYMENT_REMINDER',
      subject: 'Overdue Payment Reminder: Invoice #{{invoice_number}}',
      preview_text: 'Outstanding balance {{remaining_due}} on Invoice #{{invoice_number}}.',
      header_title: '{{company_name}}',
      custom_logo_url: '',
      heading: 'Overdue Payment Reminder',
      body_html:
        '<p style="margin:0 0 12px 0;">Dear <strong>{{client_name}}</strong>,</p>' +
        '<p style="margin:0 0 14px 0;">This is a formal payment reminder regarding Invoice <strong>#{{invoice_number}}</strong>, which was due on <strong>{{due_date}}</strong>.</p>' +
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f8fafc;border:1px solid #e2e8f0;margin:16px 0;">' +
        '<tr><td style="padding:14px 16px;">' +
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="font-size:14px;">' +
        '<tr><td style="padding:5px 0;color:#64748b;">Total Invoice Amount:</td><td align="right" style="padding:5px 0;font-weight:bold;color:#0f172a;">{{total_amount}}</td></tr>' +
        '<tr><td style="padding:5px 0;color:#16a34a;">Total Paid Amount:</td><td align="right" style="padding:5px 0;font-weight:bold;color:#16a34a;">- {{paid_amount}}</td></tr>' +
        '<tr><td style="padding:8px 0 0 0;border-top:2px solid #cbd5e1;font-weight:bold;color:#dc2626;">Outstanding Balance Due:</td><td align="right" style="padding:8px 0 0 0;border-top:2px solid #cbd5e1;font-weight:bold;color:#dc2626;">{{remaining_due}}</td></tr>' +
        '</table></td></tr></table>' +
        '{{installment_breakdown_html}}' +
        '<p style="margin:0;">Please arrange payment for the remaining balance of <strong>{{remaining_due}}</strong> at your earliest convenience.</p>',
      button_text: '',
      button_url: '',
      footer_text: defaultFooter,
      contact_info: defaultContact,
      bg_color: '#f1f5f9',
      card_color: '#ffffff',
      header_bg_color: '#0f172a',
      text_color: '#334155',
      accent_color: '#dc2626',
      variables: JSON.stringify([
        '{{client_name}}',
        '{{invoice_number}}',
        '{{due_date}}',
        '{{total_amount}}',
        '{{paid_amount}}',
        '{{remaining_due}}',
      ]),
      is_active: true,
    },
    {
      id: 'tpl-10',
      name: 'Welcome Email & Portal Access Link',
      code: 'CLIENT_WELCOME',
      subject: 'Welcome to {{company_name}} - Client Portal Access',
      preview_text: 'Activate your Client Portal account to view certificates and invoices.',
      header_title: '{{company_name}}',
      custom_logo_url: '',
      heading: 'Welcome to {{company_name}}',
      body_html:
        '<p style="margin:0 0 12px 0;">Dear <strong>{{client_name}}</strong>,</p>' +
        '<p style="margin:0 0 12px 0;">Your client portal account has been created successfully.</p>' +
        '<p style="margin:0 0 14px 0;">Click the button below to set your password and access your safety documents, certificates, and invoices:</p>',
      button_text: 'Set Up Password & Login',
      button_url: '{{setup_password_link}}',
      footer_text: defaultFooter,
      contact_info: defaultContact,
      bg_color: '#f1f5f9',
      card_color: '#ffffff',
      header_bg_color: '#0f172a',
      text_color: '#334155',
      accent_color: '#10b981',
      variables: JSON.stringify([
        '{{client_name}}',
        '{{setup_password_link}}',
        '{{company_name}}',
      ]),
      is_active: true,
    },
    {
      id: 'tpl-11',
      name: 'Custom Compose Email',
      code: 'CUSTOM_EMAIL',
      subject: 'Message from {{company_name}}',
      preview_text: 'Important communication from {{company_name}}.',
      header_title: '{{company_name}}',
      custom_logo_url: '',
      heading: '',
      body_html:
        '<p style="margin:0 0 12px 0;">Dear <strong>{{client_name}}</strong>,</p>' +
        '<div>{{custom_message}}</div>',
      button_text: '',
      button_url: '',
      footer_text: defaultFooter,
      contact_info: defaultContact,
      bg_color: '#f1f5f9',
      card_color: '#ffffff',
      header_bg_color: '#0f172a',
      text_color: '#334155',
      accent_color: '#2563eb',
      variables: JSON.stringify(['{{client_name}}', '{{custom_message}}', '{{company_name}}']),
      is_active: true,
    },
  ];
}

@Injectable()
export class TemplateEngineService {
  private readonly logger = new Logger(TemplateEngineService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mailService: MailService,
    @Inject(forwardRef(() => EmailQueueService))
    private readonly emailQueue: EmailQueueService,
    private readonly whatsappService: WhatsAppNotificationService,
    private readonly whatsappQueue: WhatsAppQueueService,
  ) {}

  normalizeTemplateCode(code: string): string {
    const upper = String(code || '').trim().toUpperCase();
    if (upper === 'TASK_ASSIGNED') return 'ENGINEER_TASK_ASSIGNMENT';
    if (upper === 'CERTIFICATE_EXPIRING') return 'CERTIFICATE_EXPIRING_15';
    if (upper === 'INSPECTION_SCHEDULED') return 'SITE_VISIT_SCHEDULE';
    return upper;
  }

  /**
   * Replaces all {{variable_name}} or {variable_name} placeholders in text/html with context values.
   */
  replacePlaceholders(
    text: string,
    context: Record<string, any>,
    escapeValues: boolean = false,
  ): string {
    if (!text) return '';
    return text.replace(/\{\{?\s*([a-zA-Z0-9_]+)\s*\}?\}/g, (_match, key) => {
      const val = context[key];
      if (val === undefined || val === null) {
        return '';
      }
      const str = String(val);
      if (escapeValues && !RAW_HTML_KEYS.has(key)) {
        return escapeHtmlAttr(str);
      }
      return str;
    });
  }

  /**
   * Builds a Gmail-safe, MSO-compatible table-based responsive email layout
   * using strictly inline styles, explicit image dimensions, and editable sections.
   */
  wrapWithBrandingLayout(
    bodyHtml: string,
    branding: any,
    template?: any,
    context: Record<string, any> = {},
  ): string {
    const companyName = branding?.company_name || 'Global Safety Solution ERP';
    const rawHeaderTitle = template?.header_title
      ? this.replacePlaceholders(template.header_title, context, false)
      : companyName;
    const headerTitle = escapeHtmlAttr(rawHeaderTitle || companyName);

    const previewText = template?.preview_text
      ? escapeHtmlAttr(this.replacePlaceholders(template.preview_text, context, false))
      : '';

    const headingText = template?.heading
      ? escapeHtmlAttr(this.replacePlaceholders(template.heading, context, false))
      : '';

    const rawButtonText = template?.button_text
      ? this.replacePlaceholders(template.button_text, context, false).trim()
      : '';
    const rawButtonUrl = template?.button_url
      ? sanitizePublicUrl(this.replacePlaceholders(template.button_url, context, false))
      : '';

    const bgColor = sanitizeHexColor(template?.bg_color, '#f1f5f9');
    const cardColor = sanitizeHexColor(template?.card_color, '#ffffff');
    const headerBgColor = sanitizeHexColor(template?.header_bg_color, '#0f172a');
    const textColor = sanitizeHexColor(template?.text_color, '#334155');
    const accentColor = sanitizeHexColor(template?.accent_color, '#2563eb');

    const candidateLogo =
      template?.custom_logo_url || branding?.company_logo_url || '';
    const safeLogoUrl = sanitizePublicUrl(candidateLogo);

    const website = branding?.website || '';
    const phone = branding?.phone || '';
    const address = branding?.address || '';
    const contactLine = template?.contact_info
      ? escapeHtmlAttr(this.replacePlaceholders(template.contact_info, context, false))
      : '';

    const footerText = template?.footer_text
      ? escapeHtmlAttr(this.replacePlaceholders(template.footer_text, context, false))
      : escapeHtmlAttr(
          branding?.footer_text ||
            'Copyright 2026 Global Safety Solution. All rights reserved. Confidential ERP communication.',
        );

    let socialLinksHtml = '';
    if (branding?.social_links) {
      try {
        const links =
          typeof branding.social_links === 'string'
            ? JSON.parse(branding.social_links)
            : branding.social_links;
        const linkItems = Object.entries(links)
          .filter(([_, url]) => Boolean(url && sanitizePublicUrl(String(url))))
          .map(
            ([platform, url]) =>
              `<a href="${escapeHtmlAttr(String(url))}" target="_blank" style="color:${accentColor};text-decoration:none;margin:0 6px;font-weight:bold;text-transform:capitalize;">${escapeHtmlAttr(platform)}</a>`,
          );
        if (linkItems.length > 0) {
          socialLinksHtml = `<p style="margin:8px 0 0 0;font-size:12px;line-height:18px;">${linkItems.join(' | ')}</p>`;
        }
      } catch (e: any) {
        this.logger.warn(`Could not parse social links for email branding: ${e?.message}`);
      }
    }

    const ctaHtml =
      rawButtonText && rawButtonUrl
        ? `
      <table role="presentation" border="0" cellspacing="0" cellpadding="0" style="margin:20px 0 12px 0;">
        <tr>
          <td align="center" bgcolor="${accentColor}" style="background-color:${accentColor};padding:12px 24px;">
            <a href="${escapeHtmlAttr(rawButtonUrl)}" target="_blank" style="font-family:'Segoe UI',Arial,sans-serif;font-size:14px;font-weight:bold;color:#ffffff;text-decoration:none;display:inline-block;">
              ${escapeHtmlAttr(rawButtonText)}
            </a>
          </td>
        </tr>
      </table>`
        : '';

    const preheaderHtml = previewText
      ? `<div style="display:none;font-size:1px;color:${bgColor};line-height:1px;max-height:0px;max-width:0px;opacity:0;overflow:hidden;">${previewText}</div>`
      : '';

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="X-UA-Compatible" content="IE=edge" />
  <title>${headerTitle}</title>
</head>
<body style="margin:0;padding:0;background-color:${bgColor};font-family:'Segoe UI',Arial,Helvetica,sans-serif;color:${textColor};-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;">
  ${preheaderHtml}
  <table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0" bgcolor="${bgColor}" style="background-color:${bgColor};width:100%;border-collapse:collapse;">
    <tr>
      <td align="center" style="padding:24px 12px;">
        <!--[if (gte mso 9)|(IE)]>
        <table role="presentation" width="600" align="center" border="0" cellspacing="0" cellpadding="0"><tr><td>
        <![endif]-->
        <table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0" bgcolor="${cardColor}" style="max-width:600px;width:100%;background-color:${cardColor};border:1px solid #e2e8f0;border-collapse:collapse;">
          <!-- HEADER -->
          <tr>
            <td align="left" bgcolor="${headerBgColor}" style="background-color:${headerBgColor};padding:22px 28px;">
              <table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0" style="border-collapse:collapse;">
                <tr>
                  <td align="left" valign="middle">
                    ${
                      safeLogoUrl
                        ? `<img src="${escapeHtmlAttr(safeLogoUrl)}" alt="${headerTitle}" width="160" style="display:block;border:0;outline:none;text-decoration:none;max-height:44px;width:auto;height:auto;" />`
                        : `<span style="font-family:'Segoe UI',Arial,sans-serif;font-size:20px;font-weight:bold;color:#ffffff;letter-spacing:-0.3px;">${headerTitle}</span>`
                    }
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <!-- BODY -->
          <tr>
            <td align="left" style="padding:28px;font-family:'Segoe UI',Arial,Helvetica,sans-serif;font-size:15px;line-height:24px;color:${textColor};">
              ${headingText ? `<h2 style="margin:0 0 16px 0;font-size:20px;line-height:26px;font-weight:bold;color:#0f172a;">${headingText}</h2>` : ''}
              ${bodyHtml}
              ${ctaHtml}
            </td>
          </tr>
          <!-- FOOTER -->
          <tr>
            <td align="center" bgcolor="#f8fafc" style="background-color:#f8fafc;padding:22px 28px;border-top:1px solid #e2e8f0;font-family:'Segoe UI',Arial,Helvetica,sans-serif;font-size:12px;line-height:18px;color:#64748b;">
              <p style="margin:0 0 6px 0;font-weight:bold;color:#475569;">${escapeHtmlAttr(companyName)}</p>
              ${address ? `<p style="margin:0 0 4px 0;">${escapeHtmlAttr(address)}</p>` : ''}
              ${contactLine ? `<p style="margin:0 0 4px 0;">${contactLine}</p>` : ''}
              ${phone || website ? `<p style="margin:0 0 6px 0;">${phone ? `Tel: ${escapeHtmlAttr(phone)}` : ''}${phone && website ? ' | ' : ''}${website ? `<a href="${escapeHtmlAttr(sanitizePublicUrl(website) || '#')}" style="color:${accentColor};text-decoration:none;">${escapeHtmlAttr(website)}</a>` : ''}</p>` : ''}
              ${socialLinksHtml}
              <table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0" style="margin:12px 0;border-collapse:collapse;">
                <tr><td style="border-top:1px solid #e2e8f0;font-size:0;line-height:0;">&nbsp;</td></tr>
              </table>
              <p style="margin:0;font-size:11px;line-height:16px;color:#94a3b8;">${footerText}</p>
            </td>
          </tr>
        </table>
        <!--[if (gte mso 9)|(IE)]>
        </td></tr></table>
        <![endif]-->
      </td>
    </tr>
  </table>
</body>
</html>`;
  }

  /**
   * Fetches template from DB, compiles placeholders using context, and wraps with Gmail-safe layout.
   */
  async renderTemplate(templateCode: string, context: Record<string, any>) {
    const normalizedCode = this.normalizeTemplateCode(templateCode);
    let template: any = null;
    let branding: any = null;

    try {
      template = await this.prisma.emailTemplate.findFirst({
        where: { code: normalizedCode, is_active: true },
      });

      branding = await this.prisma.emailBranding.findFirst({
        orderBy: { created_at: 'desc' },
      });
    } catch (error: any) {
      this.logger.warn(`Failed to query database for template ${normalizedCode}: ${error?.message}`);
    }

    if (!template || (normalizedCode === 'QUOTATION_PROPOSAL' && template.is_default_customized === false)) {
      template = this.getDefaultFallbackTemplate(normalizedCode);
    }

    const frontendUrl = (
      process.env.FRONTEND_URL || 'https://global-safety-solution.vercel.app'
    ).replace(/\/$/, '');
    const mergedContext: Record<string, any> = {
      company_name: branding?.company_name || 'Global Safety Solution ERP',
      current_year: new Date().getFullYear(),
      frontend_url: frontendUrl,
      ...context,
    };
    if (!mergedContext.review_link && mergedContext.acceptance_link) {
      mergedContext.review_link = mergedContext.acceptance_link;
    }
    if (!mergedContext.accept_link && mergedContext.acceptance_link) {
      mergedContext.accept_link = mergedContext.acceptance_link;
    }

    const renderedSubject = this.replacePlaceholders(template.subject, mergedContext, false);
    const renderedBody = this.replacePlaceholders(template.body_html, mergedContext, true);
    const finalHtml = this.wrapWithBrandingLayout(renderedBody, branding, template, mergedContext);
    const plainText = this.buildPlainText(template, renderedBody, mergedContext);

    return {
      subject: renderedSubject,
      html: finalHtml,
      text: plainText,
      template,
      gmailWarnings: checkGmailCompatibilityWarnings(template, branding),
    };
  }

  private buildPlainText(
    template: any,
    renderedBody: string,
    context: Record<string, any>,
  ): string {
    const ctaPlain =
      template?.button_text && template?.button_url
        ? `\n${this.replacePlaceholders(template.button_text, context, false)}: ${this.replacePlaceholders(template.button_url, context, false)}\n`
        : '';
    const headingPlain = template?.heading
      ? `${this.replacePlaceholders(template.heading, context, false)}\n\n`
      : '';
    const footerPlain = template?.footer_text
      ? `\n\n---\n${this.replacePlaceholders(template.footer_text, context, false)}`
      : '';

    return `${headingPlain}${htmlToPlainText(renderedBody)}${ctaPlain}${footerPlain}`.trim();
  }

  /**
   * Live Preview renderer for frontend modal testing with sample data.
   */
  async renderPreview(templateIdOrCode: string, customContext?: Record<string, any>) {
    let template: any = null;
    let branding: any = null;

    try {
      template = await this.prisma.emailTemplate.findFirst({
        where: {
          OR: [{ id: templateIdOrCode }, { code: this.normalizeTemplateCode(templateIdOrCode) }],
        },
      });

      branding = await this.prisma.emailBranding.findFirst({
        orderBy: { created_at: 'desc' },
      });
    } catch (e: any) {
      this.logger.warn(`Preview template query notice: ${e?.message}`);
    }

    const normalizedKey = this.normalizeTemplateCode(templateIdOrCode);
    if (!template || (normalizedKey === 'QUOTATION_PROPOSAL' && template.is_default_customized === false)) {
      template = this.getDefaultFallbackTemplate(normalizedKey);
    }

    // Allow unsaved draft fields in customContext.__draftTemplate to preview immediately
    const effectiveTemplate = customContext?.__draftTemplate
      ? { ...template, ...customContext.__draftTemplate }
      : template;

    const cleanContext = { ...(customContext || {}) };
    delete cleanContext.__draftTemplate;

    const frontendUrl = (
      process.env.FRONTEND_URL || 'https://global-safety-solution.vercel.app'
    ).replace(/\/$/, '');
    const sampleContext = {
      client_name: 'Acme Industrial Safety Ltd',
      quotation_number: 'QT-2026-0042',
      invoice_number: 'INV-2026-0108',
      certificate_number: 'CERT-GSS-9912',
      engineer_name: 'Er. Rajesh Sharma',
      task_title: 'Overhead Crane Inspection',
      project_name: 'Jamshedpur Plant Phase 2',
      priority: 'HIGH',
      due_date: '25-Aug-2026',
      amount: 'Rs. 45,000.00',
      total_amount: '45,000.00',
      paid_amount: '15,000.00',
      remaining_due: '30,000.00',
      scheduled_date: '15-Aug-2026',
      expiry_date: '31-Dec-2026',
      days_remaining: '15',
      certificate_name: 'Fire Safety Certificate - Grade A',
      site_location: 'Plot 42, GIDC Industrial Estate, Vadodara',
      review_link: `${frontendUrl}/verify/proposal/demo?action=review&token=demo`,
      accept_link: `${frontendUrl}/verify/proposal/demo?action=accept&token=demo`,
      acceptance_link: `${frontendUrl}/verify/proposal/demo?action=review&token=demo`,
      setup_password_link: `${frontendUrl}/verify/setup-password?token=demo`,
      custom_message: 'This is a sample message preview.',
      company_name: branding?.company_name || 'Global Safety Solution ERP',
      ...cleanContext,
    };

    const renderedSubject = this.replacePlaceholders(
      effectiveTemplate.subject,
      sampleContext,
      false,
    );
    const renderedBody = this.replacePlaceholders(
      effectiveTemplate.body_html,
      sampleContext,
      true,
    );
    const finalHtml = this.wrapWithBrandingLayout(
      renderedBody,
      branding,
      effectiveTemplate,
      sampleContext,
    );

    return {
      template_name: effectiveTemplate.name,
      template_code: effectiveTemplate.code,
      subject: renderedSubject,
      html: finalHtml,
      text: this.buildPlainText(effectiveTemplate, renderedBody, sampleContext),
      gmailWarnings: checkGmailCompatibilityWarnings(effectiveTemplate, branding),
      sampleContext,
    };
  }

  async resolvePhoneFromEmail(email: string): Promise<string | null> {
    if (!email) return null;
    try {
      const client = await this.prisma.client.findFirst({
        where: { email },
        select: { phone: true },
      });
      if (client?.phone) return client.phone;

      const contact = await this.prisma.clientContact.findFirst({
        where: { email },
        select: { phone: true },
      });
      if (contact?.phone) return contact.phone;

      const user = await this.prisma.user.findFirst({
        where: { email },
        select: { phone: true },
      });
      if (user?.phone) return user.phone;

      const lead = await this.prisma.lead.findFirst({
        where: { email },
        select: { phone: true },
      });
      if (lead?.phone) return lead.phone;
    } catch (e) {
      this.logger.warn(`Could not resolve phone for email ${email}: ${e}`);
    }
    return null;
  }

  async sendTemplatedEmail(options: SendTemplatedMailOptions) {
    const normalizedCode = this.normalizeTemplateCode(options.templateCode);
    const rendered = await this.renderTemplate(normalizedCode, options.context);

    const logRecord = await this.emailQueue.enqueueEmail({
      recipient: options.to,
      subject: options.subjectOverride?.trim() || rendered.subject,
      bodyHtml: rendered.html,
      bodyText: rendered.text,
      module: options.module || normalizedCode,
      templateCode: normalizedCode,
      scheduledFor: options.scheduledFor,
      attachments: options.attachments,
    });

    setImmediate(async () => {
      try {
        const phone = await this.resolvePhoneFromEmail(options.to);
        if (phone) {
          await this.whatsappQueue.enqueueNotification({
            to: phone,
            templateCode: normalizedCode,
            context: options.context || {},
            scheduledFor: options.scheduledFor,
          });
        }
      } catch (err: any) {
        this.logger.error(
          `Failed to enqueue WhatsApp notification event '${normalizedCode}': ${err?.message}`,
        );
      }
    });

    return {
      success: true,
      message: `Email queued for ${options.to}`,
      logId: logRecord.id,
      status: logRecord.status,
    };
  }

  getDefaultFallbackTemplate(code: string) {
    const normalized = this.normalizeTemplateCode(code);
    const found = getDefaultTemplatesCatalog().find((t) => t.code === normalized);
    if (found) return found;

    return {
      id: `default-${normalized}`,
      name: `${normalized} Template`,
      code: normalized,
      subject: `System Notification: ${normalized}`,
      preview_text: '',
      header_title: '{{company_name}}',
      custom_logo_url: '',
      heading: normalized.replace(/_/g, ' '),
      body_html: `<p style="margin:0 0 12px 0;">Hello {{client_name}},</p><p style="margin:0;">This is an automated notification regarding ${escapeHtmlAttr(normalized)}.</p>`,
      button_text: '',
      button_url: '',
      footer_text:
        'Copyright 2026 Global Safety Solution. All rights reserved. Confidential ERP communication.',
      contact_info: 'support@globalsafetysolution.in',
      bg_color: '#f1f5f9',
      card_color: '#ffffff',
      header_bg_color: '#0f172a',
      text_color: '#334155',
      accent_color: '#2563eb',
      variables: JSON.stringify(['{{client_name}}', '{{company_name}}']),
      is_active: true,
    };
  }
}
