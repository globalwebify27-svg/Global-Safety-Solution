import * as crypto from 'crypto';

jest.mock('uuid', () => ({
  v4: () => crypto.randomUUID(),
}));

import { ForbiddenException, UnauthorizedException, BadRequestException } from '@nestjs/common';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { QuotationsService } from './quotations.service';
import { LocalStorageService } from '../common/services/local-storage.service';
import { TemplateEngineService } from '../email-management/template-engine.service';

describe('Quotations PDF, Vault Healing, and Secure Proposal Token Workflow', () => {
  let tmpUploadDir: string;
  let origUploadDir: string | undefined;
  let quotationStore: Map<string, any>;
  let documentStore: any[];
  let userStore: Map<string, any>;
  let clientStore: Map<string, any>;
  let leadTxStore: any[];
  let leadStore: Map<string, any>;
  let mockPrisma: any;
  let mockNotifications: any;
  let mockEmailQueue: any;
  let templateEngine: TemplateEngineService;
  let quotationsService: QuotationsService;

  beforeEach(() => {
    tmpUploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gss-quotations-test-'));
    origUploadDir = process.env.PERSISTENT_UPLOAD_DIR;
    process.env.PERSISTENT_UPLOAD_DIR = tmpUploadDir;

    quotationStore = new Map();
    documentStore = [];
    userStore = new Map();
    clientStore = new Map();
    leadTxStore = [];
    leadStore = new Map();

    quotationStore.set('quote-1', {
      id: 'quote-1',
      quote_number: 'GSS/QT/2026/001',
      date: new Date('2026-12-01T00:00:00Z'),
      valid_until: new Date('2027-01-15T00:00:00Z'),
      status: 'SENT',
      subtotal: 10000,
      discount: 0,
      tax_amount: 1800,
      cgst: 900,
      sgst: 900,
      igst: 0,
      total_amount: 11800,
      notes: '<p>Valid for 30 days</p>',
      billing_address: 'Ranchi Industrial Estate',
      client_id: 'client-1',
      lead_id: 'lead-1',
      updated_at: new Date('2026-12-01T10:00:00Z'),
      client: {
        id: 'client-1',
        name: 'Acme Industrial Ltd',
        email: 'client@acme.test',
        contact_person: 'Aarav Verma',
        phone: '9999999999',
        billing_address: 'Ranchi Industrial Estate',
      },
      lead: {
        id: 'lead-1',
        client_id: 'client-1',
        company_name: 'Acme Industrial Ltd',
        email: 'client@acme.test',
        contact_person: 'Aarav Verma',
        phone: '9999999999',
      },
      items: [
        {
          id: 'item-1',
          description: 'Safety Audit & Pressure Vessel Testing',
          quantity: 1,
          uom: 'NOS',
          unit_price: 10000,
          total: 10000,
          sort_order: 0,
        },
      ],
    });

    clientStore.set('client-1', { id: 'client-1', email: 'client@acme.test', name: 'Acme Industrial Ltd' });
    clientStore.set('client-2', { id: 'client-2', email: 'other@other.test', name: 'Other Corp' });

    userStore.set('client-user-1', {
      id: 'client-user-1',
      email: 'client@acme.test',
      designation: 'CLIENT',
      roles: [{ role: { name: 'CLIENT' } }],
    });
    userStore.set('client-user-2', {
      id: 'client-user-2',
      email: 'other@other.test',
      designation: 'CLIENT',
      roles: [{ role: { name: 'CLIENT' } }],
    });
    userStore.set('admin-1', {
      id: 'admin-1',
      email: 'admin@globalsafety.com',
      designation: 'SUPER_ADMIN',
      roles: [{ role: { name: 'SUPER_ADMIN' } }],
    });

    leadStore.set('lead-1', { id: 'lead-1', status: 'PROPOSAL' });

    mockPrisma = {
      quotation: {
        findUnique: jest.fn(async ({ where }: any) => quotationStore.get(where.id) || null),
        update: jest.fn(async ({ where, data }: any) => {
          const existing = quotationStore.get(where.id);
          if (!existing) throw new Error('Not found');
          const updated = { ...existing, ...data, updated_at: new Date() };
          quotationStore.set(where.id, updated);
          return updated;
        }),
      },
      document: {
        findFirst: jest.fn(async ({ where }: any) => {
          return (
            documentStore.find((d) => {
              if (where?.category && d.category !== where.category) return false;
              if (Array.isArray(where?.OR)) {
                return where.OR.some(
                  (cond: any) =>
                    (cond.file_url && d.file_url === cond.file_url) ||
                    (cond.name && d.name === cond.name),
                );
              }
              return false;
            }) || null
          );
        }),
        create: jest.fn(async ({ data }: any) => {
          const row = { id: `doc-${documentStore.length + 1}`, ...data };
          documentStore.push(row);
          return row;
        }),
        update: jest.fn(async ({ where, data }: any) => {
          const idx = documentStore.findIndex((d) => d.id === where.id);
          if (idx === -1) throw new Error('Doc not found');
          documentStore[idx] = { ...documentStore[idx], ...data };
          return documentStore[idx];
        }),
      },
      user: {
        findUnique: jest.fn(async ({ where }: any) => userStore.get(where.id) || null),
      },
      client: {
        findFirst: jest.fn(async ({ where }: any) => {
          return Array.from(clientStore.values()).find((c) => c.email === where.email) || null;
        }),
      },
      leadTransaction: {
        findFirst: jest.fn(async () => null),
        create: jest.fn(async ({ data }: any) => {
          leadTxStore.push(data);
          return data;
        }),
      },
      lead: {
        update: jest.fn(async ({ where, data }: any) => {
          const existing = leadStore.get(where.id);
          const updated = { ...existing, ...data };
          leadStore.set(where.id, updated);
          return updated;
        }),
      },
      emailTemplate: {
        findFirst: jest.fn(async () => null),
      },
      emailBranding: {
        findFirst: jest.fn(async () => null),
      },
      notificationRule: {
        findFirst: jest.fn(async () => null),
      },
    };

    mockNotifications = {
      notifyAdmins: jest.fn(async () => undefined),
    };

    mockEmailQueue = {
      enqueueEmail: jest.fn(async (payload: any) => ({
        id: 'email-log-1',
        status: 'QUEUED',
        ...payload,
      })),
    };

    templateEngine = new TemplateEngineService(
      mockPrisma,
      { sendMail: jest.fn() } as any,
      mockEmailQueue,
      {} as any,
      { enqueueNotification: jest.fn() } as any,
    );

    quotationsService = new QuotationsService(
      mockPrisma,
      mockNotifications,
      templateEngine,
      new LocalStorageService(),
    );
  });

  afterEach(() => {
    if (origUploadDir === undefined) {
      delete process.env.PERSISTENT_UPLOAD_DIR;
    } else {
      process.env.PERSISTENT_UPLOAD_DIR = origUploadDir;
    }
    fs.rmSync(tmpUploadDir, { recursive: true, force: true });
  });

  it('generates and persists quotation PDF with portable /quotations/:id/pdf Vault link and no duplicates', async () => {
    const first = await quotationsService.getOrCreateQuotationPdf('quote-1');
    expect(first.filename).toBe('Quotation-GSS-QT-2026-001.pdf');
    expect(first.buffer.subarray(0, 5).toString('utf8')).toBe('%PDF-');
    expect(documentStore).toHaveLength(1);
    expect(documentStore[0].file_url).toBe('/quotations/quote-1/pdf');

    // Second call uses canonical PDF and does not duplicate Document rows
    const second = await quotationsService.getOrCreateQuotationPdf('quote-1');
    expect(second.buffer.length).toBeGreaterThan(0);
    expect(documentStore).toHaveLength(1);

    // Even if cached disk file is deleted, regenerates seamlessly without 404
    const canonicalPath = path.join(tmpUploadDir, 'quotations', 'quote-1.pdf');
    fs.unlinkSync(canonicalPath);
    const third = await quotationsService.getOrCreateQuotationPdf('quote-1');
    expect(third.buffer.subarray(0, 5).toString('utf8')).toBe('%PDF-');
    expect(documentStore).toHaveLength(1);
  });

  it('enforces client ownership on authenticated quotation PDF access', async () => {
    const ownPdf = await quotationsService.getQuotationPdfForUser('quote-1', {
      userId: 'client-user-1',
    });
    expect(ownPdf.buffer.subarray(0, 5).toString('utf8')).toBe('%PDF-');

    const adminPdf = await quotationsService.getQuotationPdfForUser('quote-1', {
      userId: 'admin-1',
    });
    expect(adminPdf.buffer.subarray(0, 5).toString('utf8')).toBe('%PDF-');

    await expect(
      quotationsService.getQuotationPdfForUser('quote-1', {
        userId: 'client-user-2',
      }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('generates and validates HMAC proposal tokens, rejecting missing, tampered, wrong-quote, or expired tokens', async () => {
    const token = quotationsService.generateProposalToken(
      quotationStore.get('quote-1'),
      'client@acme.test',
    );

    const verified = quotationsService.verifyProposalToken('quote-1', token);
    expect(verified.qid).toBe('quote-1');
    expect(verified.purpose).toBe('QUOTATION_PROPOSAL');

    // Missing token
    expect(() => quotationsService.verifyProposalToken('quote-1', '')).toThrow(
      UnauthorizedException,
    );

    // Tampered token
    const tampered = `${token.slice(0, -4)}AAAA`;
    expect(() => quotationsService.verifyProposalToken('quote-1', tampered)).toThrow(
      ForbiddenException,
    );

    // Token bound to another quotation ID
    expect(() => quotationsService.verifyProposalToken('quote-other', token)).toThrow(
      ForbiddenException,
    );

    // Expired token
    const expiredPayload = Buffer.from(
      JSON.stringify({
        qid: 'quote-1',
        qno: 'GSS/QT/2026/001',
        purpose: 'QUOTATION_PROPOSAL',
        iat: Date.now() - 100000,
        exp: Date.now() - 1000,
      }),
      'utf8',
    ).toString('base64url');
    const crypto = require('crypto');
    const secret =
      process.env.PROPOSAL_TOKEN_SECRET ||
      process.env.JWT_SECRET ||
      'fallback_secret_for_development';
    const sig = crypto.createHmac('sha256', secret).update(expiredPayload).digest('base64url');
    expect(() =>
      quotationsService.verifyProposalToken('quote-1', `${expiredPayload}.${sig}`),
    ).toThrow(UnauthorizedException);
  });

  it('sends QUOTATION_PROPOSAL email with tokenized Review Proposal and Accept Proposal links and supports secure acceptance', async () => {
    const res = await quotationsService.sendQuotationProposal('quote-1');
    expect(res.success).toBe(true);
    expect(mockEmailQueue.enqueueEmail).toHaveBeenCalledTimes(1);

    const enqueued = mockEmailQueue.enqueueEmail.mock.calls[0][0];
    expect(enqueued.bodyHtml).toContain('Review Proposal');
    expect(enqueued.bodyHtml).toContain('Accept Proposal');
    expect(enqueued.bodyHtml).toContain('/verify/proposal/quote-1?action=review&amp;token=');
    expect(enqueued.bodyHtml).toContain('/verify/proposal/quote-1?action=accept&amp;token=');
    expect(enqueued.bodyText).toContain('/verify/proposal/quote-1?action=review&token=');
    expect(enqueued.bodyText).toContain('/verify/proposal/quote-1?action=accept&token=');

    const match = enqueued.bodyHtml.match(/action=accept&amp;token=([^"&]+)/);
    expect(match).toBeTruthy();
    const extractedToken = decodeURIComponent(match![1]);

    const proposal = await quotationsService.getPublicProposalByToken('quote-1', extractedToken);
    expect(proposal.quote_number).toBe('GSS/QT/2026/001');
    expect(proposal.status).toBe('SENT');

    const accepted = await quotationsService.acceptProposalWithToken(
      'quote-1',
      extractedToken,
      'Aarav Verma',
    );
    expect(accepted.success).toBe(true);
    expect(accepted.alreadyAccepted).toBe(false);
    expect(accepted.quotation.status).toBe('ACCEPTED');
    expect(leadStore.get('lead-1').status).toBe('WON');
    expect(leadTxStore).toHaveLength(1);

    // Idempotent second acceptance
    const secondAccept = await quotationsService.acceptProposalWithToken(
      'quote-1',
      extractedToken,
    );
    expect(secondAccept.alreadyAccepted).toBe(true);
    expect(leadTxStore).toHaveLength(1);

    // Reject VOID quotation acceptance
    quotationStore.get('quote-1').status = 'VOID';
    await expect(
      quotationsService.acceptProposalWithToken('quote-1', extractedToken),
    ).rejects.toThrow(BadRequestException);
  });
});
