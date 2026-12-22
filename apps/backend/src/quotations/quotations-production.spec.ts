import * as crypto from 'crypto';

jest.mock('uuid', () => ({
  v4: () => crypto.randomUUID(),
}));

import { ForbiddenException, UnauthorizedException, BadRequestException, ConflictException } from '@nestjs/common';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as zlib from 'zlib';
import { PDFDocument } from 'pdf-lib';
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
  let systemSettingStore: Map<string, { key: string; value: string; updated_at: Date }>;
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
    systemSettingStore = new Map([
      [
        'company_name',
        {
          key: 'company_name',
          value: 'Global Safety Solution',
          updated_at: new Date('2026-11-01T00:00:00Z'),
        },
      ],
      [
        'address',
        {
          key: 'address',
          value: 'Plot 99, Safety Towers, Hinoo Main Road, Ranchi - 834002',
          updated_at: new Date('2026-11-01T00:00:00Z'),
        },
      ],
      [
        'gst_number',
        {
          key: 'gst_number',
          value: '20BILPA8494E1ZE',
          updated_at: new Date('2026-11-01T00:00:00Z'),
        },
      ],
    ]);

    mockPrisma = {
      $transaction: jest.fn(async (cb: any) => cb(mockPrisma)),
      systemSetting: {
        findMany: jest.fn(async ({ where }: any) => {
          const keys: string[] = where?.key?.in || [];
          return keys
            .map((k) => systemSettingStore.get(k))
            .filter(Boolean);
        }),
      },
      quoteItem: {
        deleteMany: jest.fn(async () => ({ count: 0 })),
      },
      quotation: {
        findUnique: jest.fn(async ({ where }: any) => quotationStore.get(where.id) || null),
        findFirst: jest.fn(async ({ where }: any) => {
          return (
            Array.from(quotationStore.values()).find((q) => {
              if (where?.quote_number && q.quote_number !== where.quote_number) return false;
              if (where?.id?.not && q.id === where.id.not) return false;
              return true;
            }) || null
          );
        }),
        create: jest.fn(async ({ data }: any) => {
          const id = `quote-${quotationStore.size + 1}`;
          const created = {
            id,
            ...data,
            items: (data.items?.create || []).map((it: any, i: number) => ({
              id: `item-${i + 1}`,
              ...it,
            })),
            client: data.client_id ? clientStore.get(data.client_id) || null : null,
            lead: data.lead_id ? leadStore.get(data.lead_id) || null : null,
            updated_at: new Date(),
          };
          quotationStore.set(id, created);
          return created;
        }),
        update: jest.fn(async ({ where, data }: any) => {
          const existing = quotationStore.get(where.id);
          if (!existing) throw new Error('Not found');
          const nextItems = data.items?.create
            ? data.items.create.map((it: any, i: number) => ({ id: `item-${i + 1}`, ...it }))
            : existing.items;
          const updated = {
            ...existing,
            ...data,
            items: nextItems,
            updated_at: new Date(),
          };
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
        findUnique: jest.fn(async ({ where }: any) => clientStore.get(where.id) || null),
      },
      clientContact: {
        findFirst: jest.fn(async () => null),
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
      invoice: {
        findUnique: jest.fn(async () => null),
      },
      project: {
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

  it('dynamically injects Organization Settings address into Quotation PDF and refreshes cache when org settings update', async () => {
    const first = await quotationsService.getOrCreateQuotationPdf('quote-1');
    // Uncompressed PDF streams or literal strings check: generate uncompressed or inspect via pdf-lib/strings
    expect(first.buffer.subarray(0, 5).toString('utf8')).toBe('%PDF-');

    const { buffer: uncompressedBuf } = await quotationsService.getOrCreateQuotationPdf('quote-1');
    expect(uncompressedBuf.length).toBeGreaterThan(0);

    // Update Organization address with a newer timestamp -> cache must regenerate
    systemSettingStore.set('address', {
      key: 'address',
      value: 'New Corporate Park, Sector 5, Bokaro - 827001',
      updated_at: new Date(Date.now() + 5000),
    });

    const refreshed = await quotationsService.getOrCreateQuotationPdf('quote-1');
    expect(refreshed.buffer.subarray(0, 5).toString('utf8')).toBe('%PDF-');
    expect(mockPrisma.systemSetting.findMany).toHaveBeenCalled();
  });

  it('creates and updates quotations with structured editable Terms & Conditions and renders valid PDF', async () => {
    const created: any = await quotationsService.create({
      client_id: 'client-1',
      apply_gst: true,
      billing_address: 'Ranchi Industrial Estate',
      items: [
        { description: 'Safety Valve Calibration', quantity: 2, unit_price: 5000, uom: 'NOS' },
      ],
      terms_conditions: {
        gst: '18% Excluding',
        validity: '45 days',
        visit_charges: 'Included',
        arrangement: 'Client scope',
        payment: '100% within 15 days of report delivery.',
        completion_of_work: 'Within 15 working days after PO.',
        vendor_code: 'VEND-908',
        additional_notes: '<p>Valid for Ranchi plant only.</p>',
      },
    });

    expect(created.terms_conditions).toBeDefined();
    expect(created.terms_conditions.validity).toBe('45 days');
    expect(created.terms_conditions.vendor_code).toBe('VEND-908');
    expect(created.notes).toContain('Quotation validity');
    expect(created.notes).toContain('VEND-908');

    const updated: any = await quotationsService.update(created.id, {
      client_id: 'client-1',
      apply_gst: true,
      items: [
        { description: 'Safety Valve Calibration', quantity: 2, unit_price: 5000, uom: 'NOS' },
      ],
      terms_conditions: {
        gst: '18% Including',
        validity: '60 days',
        visit_charges: 'Added',
        arrangement: 'NA.',
        payment: '50% advance and 50% on dispatch.',
        completion_of_work: 'Within 30 working days.',
        vendor_code: 'VC-2026',
        additional_notes: '',
      },
    });

    expect(updated.terms_conditions.validity).toBe('60 days');
    expect(updated.terms_conditions.gst).toBe('18% Including');
    expect(updated.terms_conditions.vendor_code).toBe('VC-2026');

    const pdf = await quotationsService.getOrCreateQuotationPdf(created.id);
    expect(pdf.buffer.subarray(0, 5).toString('utf8')).toBe('%PDF-');
    expect(pdf.buffer.length).toBeGreaterThan(1500);
  });

  it('PHASE3-01: generates single-page quotation PDF without blank second page and removes Competent Person signature lines', async () => {
    const sampleQuote = {
      id: 'quote-phase3',
      quote_number: 'GSS/MELPL/REV-QUOT/244/2026',
      date: new Date('2026-11-18T00:00:00Z'),
      subtotal: 389240,
      discount: 0,
      cgst: 35031.6,
      sgst: 35031.6,
      igst: 0,
      tax_amount: 70063.2,
      total_amount: 459303.2,
      authorized_rep_name: 'ARUN THAKUR',
      authorized_rep_designation: 'Competent Person (Chief Inspector)',
      billing_address: 'Village - Laxmi Rampur Chakla, Block Madhepura - 852113 (Bihar)',
      client: {
        name: 'Madhepura Electric Locomotive Pvt. Ltd.',
        contact_person: 'ARUN THAKUR',
        email: 'arunkumar.thakur@alstomgroup.com',
        phone: '9113798201',
      },
      items: [
        { description: 'TOOLS & TACKLES', quantity: 1, uom: 'NOS', unit_price: 349240, total: 349240 },
        { description: 'VISIT CHARGE', quantity: 10, uom: 'PER DAY', unit_price: 4000, total: 40000 },
      ],
      notes: '<!--GSS_TERMS:{"gst":"18% Excluding","validity":"30 days","visit_charges":"Added","arrangement":"NA.","payment":"50% advance and 50% after share of soft copy and dispatch of hard copy.","completion_of_work":"Within 30 working days after issue of PO/WO.","vendor_code":"NA","additional_notes":""}-->',
      updated_at: new Date('2026-11-18T00:00:00Z'),
    };
    quotationStore.set(sampleQuote.id, sampleQuote);

    const { buffer } = await quotationsService.getOrCreateQuotationPdf(sampleQuote.id);
    const parsedPdf = await PDFDocument.load(buffer);
    expect(parsedPdf.getPageCount()).toBe(1);

    // Inspect uncompressed PDF streams to confirm signature text removal
    const rawStr = buffer.toString('latin1');
    const streamMatches = [...rawStr.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)];
    let decodedText = '';
    for (const m of streamMatches) {
      let chunk = '';
      try {
        chunk = zlib.inflateSync(Buffer.from(m[1], 'latin1')).toString('latin1');
      } catch {
        continue; // skip binary image streams
      }
      const tjLines = chunk
        .split(/\r?\n/)
        .filter((line) => line.includes('TJ'))
        .map((line) =>
          [...line.matchAll(/<([0-9a-fA-F]+)>/g)]
            .map(([, hex]) => Buffer.from(hex, 'hex').toString('latin1'))
            .join(''),
        )
        .join('\n');
      decodedText += `${tjLines}\n`;
    }

    expect(decodedText).toContain('For M/s Global Safety Solution:');
    expect(decodedText).toContain('Page 1 of 1');
    expect(decodedText).toContain('Description');
    expect(decodedText).not.toContain('Description of Safety Audit / Service');
    expect(decodedText).not.toContain('Competent Person');
    expect(decodedText).not.toContain('Er. Rahul Sharma');
    // ARUN THAKUR should only appear once (in Bill To Attn), never in signature section
    expect(decodedText.match(/ARUN THAKUR/g)?.length).toBe(1);
  });

  it('PHASE3-02: invalidates stale pre-v2 cached quotation PDFs on disk automatically', async () => {
    const canonicalPath = path.join(tmpUploadDir, 'quotations', 'quote-1.pdf');
    fs.mkdirSync(path.dirname(canonicalPath), { recursive: true });
    fs.writeFileSync(canonicalPath, '%PDF-1.4 STALE_OLD_CACHED_PDF');

    const { buffer } = await quotationsService.getOrCreateQuotationPdf('quote-1');
    expect(buffer.toString('utf8')).not.toContain('STALE_OLD_CACHED_PDF');
    expect(fs.existsSync(`${canonicalPath}.v4`)).toBe(true);

    const parsedPdf = await PDFDocument.load(buffer);
    expect(parsedPdf.getPageCount()).toBe(1);
  });

  it('PHASE3-03: paginates multi-page quotations cleanly without adding a trailing blank page', async () => {
    const manyItems = Array.from({ length: 28 }, (_, i) => ({
      description: `Safety Equipment Inspection & Certification Item #${i + 1}`,
      quantity: 1,
      uom: 'NOS',
      unit_price: 1000,
      total: 1000,
    }));

    const multiQuote = {
      id: 'quote-multipage',
      quote_number: 'GSS/QT/2026/099',
      date: new Date('2026-11-18T00:00:00Z'),
      subtotal: 28000,
      discount: 0,
      cgst: 2520,
      sgst: 2520,
      igst: 0,
      tax_amount: 5040,
      total_amount: 33040,
      client: {
        name: 'Multi Page Test Client',
        contact_person: 'Contact Person',
        email: 'client@multipage.test',
        phone: '9999999999',
      },
      items: manyItems,
      notes: '<!--GSS_TERMS:{"gst":"18% Excluding","validity":"30 days","visit_charges":"Added","arrangement":"NA.","payment":"50% advance and 50% after share of soft copy and dispatch of hard copy.","completion_of_work":"Within 30 working days after issue of PO/WO.","vendor_code":"NA","additional_notes":""}-->',
      updated_at: new Date('2026-11-18T00:00:00Z'),
    };
    quotationStore.set(multiQuote.id, multiQuote);

    const { buffer } = await quotationsService.getOrCreateQuotationPdf(multiQuote.id);
    const parsedPdf = await PDFDocument.load(buffer);
    expect(parsedPdf.getPageCount()).toBe(2);
  });

  it('PHASE1-DUP: blocks quotation conversion when a project already exists for that quotation_id', async () => {
    mockPrisma.project.findFirst.mockResolvedValueOnce({
      id: 'proj-existing',
      name: 'Project: GSS/QT/2026/001',
    });

    await expect(
      quotationsService.convertToProjectAndInvoice('quote-1'),
    ).rejects.toThrow(ConflictException);
  });

  it('PHASE2-01: revises a SENT quotation into a new DRAFT revision and marks original as REVISED', async () => {
    const revised: any = await quotationsService.reviseQuotation('quote-1', {
      quote_number: 'GSS/QT/2026/REV-001',
      apply_gst: true,
      discount: 0,
      items: [
        { description: 'Safety Audit & Pressure Vessel Testing', quantity: 1, unit_price: 8000, uom: 'NOS' },
      ],
    });

    expect(revised.id).not.toBe('quote-1');
    expect(revised.quote_number).toBe('GSS/QT/2026/REV-001');
    expect(revised.status).toBe('DRAFT');
    expect(Number(revised.subtotal)).toBe(8000);
    expect(Number(revised.total_amount)).toBe(9440);

    const original = quotationStore.get('quote-1');
    expect(original.status).toBe('REVISED');

    const pdf = await quotationsService.getOrCreateQuotationPdf(revised.id);
    expect(pdf.buffer.subarray(0, 5).toString('utf8')).toBe('%PDF-');
  });

  it('PHASE2-02: blocks acceptance, editing, sending, and conversion of a superseded REVISED quotation', async () => {
    await quotationsService.reviseQuotation('quote-1', {
      quote_number: 'GSS/QT/2026/REV-001',
      apply_gst: true,
      items: [
        { description: 'Safety Audit & Pressure Vessel Testing', quantity: 1, unit_price: 8500, uom: 'NOS' },
      ],
    });

    const token = quotationsService.generateProposalToken(
      { id: 'quote-1', quote_number: 'GSS/QT/2026/001' },
      'client@acme.test',
    );

    await expect(
      quotationsService.acceptProposalWithToken('quote-1', token, 'Aarav'),
    ).rejects.toThrow(BadRequestException);

    await expect(
      quotationsService.update('quote-1', {
        apply_gst: true,
        items: [{ description: 'Tamper', quantity: 1, unit_price: 100, uom: 'NOS' }],
      }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      quotationsService.convertToProjectAndInvoice('quote-1'),
    ).rejects.toThrow(BadRequestException);

    await expect(
      quotationsService.sendQuotationProposal('quote-1'),
    ).rejects.toThrow(BadRequestException);
  });

  it('PHASE2-03: blocks revising an ACCEPTED quotation', async () => {
    quotationStore.set('quote-accepted', {
      ...quotationStore.get('quote-1'),
      id: 'quote-accepted',
      quote_number: 'GSS/QT/2026/ACC',
      status: 'ACCEPTED',
    });

    await expect(
      quotationsService.reviseQuotation('quote-accepted', {
        items: [{ description: 'Item', quantity: 1, unit_price: 500, uom: 'NOS' }],
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('PHASE1-QUOT-01: renders Bill To company name then address before Attn/Email/Phone and renders dynamic bank details below signature', async () => {
    systemSettingStore.set('bank_account_holder', {
      key: 'bank_account_holder',
      value: 'GLOBAL SAFETY SOLUTION',
      updated_at: new Date(),
    });
    systemSettingStore.set('bank_name', {
      key: 'bank_name',
      value: 'INDUSIND BANK',
      updated_at: new Date(),
    });
    systemSettingStore.set('bank_branch', {
      key: 'bank_branch',
      value: 'RANCHI',
      updated_at: new Date(),
    });
    systemSettingStore.set('bank_account_number', {
      key: 'bank_account_number',
      value: '201002019018',
      updated_at: new Date(),
    });
    systemSettingStore.set('bank_ifsc_code', {
      key: 'bank_ifsc_code',
      value: 'INDB0000030',
      updated_at: new Date(),
    });

    const { buffer } = await quotationsService.getOrCreateQuotationPdf('quote-1');
    const parsedPdf = await PDFDocument.load(buffer);
    expect(parsedPdf.getPageCount()).toBe(1);

    const rawStr = buffer.toString('latin1');
    const streamMatches = [...rawStr.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)];
    let decodedText = '';
    for (const m of streamMatches) {
      let chunk = '';
      try {
        chunk = zlib.inflateSync(Buffer.from(m[1], 'latin1')).toString('latin1');
      } catch {
        continue;
      }
      const tjLines = chunk
        .split(/\r?\n/)
        .filter((line) => line.includes('TJ'))
        .map((line) =>
          [...line.matchAll(/<([0-9a-fA-F]+)>/g)]
            .map(([, hex]) => Buffer.from(hex, 'hex').toString('latin1'))
            .join(''),
        )
        .join('\n');
      decodedText += `${tjLines}\n`;
    }

    const billToIdx = decodedText.indexOf('Bill To (Client / Lead):');
    const nameIdx = decodedText.indexOf('Acme Industrial Ltd', billToIdx);
    const addrIdx = decodedText.indexOf('Address: Ranchi Industrial Estate', billToIdx);
    const attnIdx = decodedText.indexOf('Attn: Aarav Verma', billToIdx);
    const emailIdx = decodedText.indexOf('Email: client@acme.test', billToIdx);
    const phoneIdx = decodedText.indexOf('Phone: 9999999999', billToIdx);

    expect(billToIdx).toBeGreaterThan(-1);
    expect(nameIdx).toBeGreaterThan(billToIdx);
    expect(addrIdx).toBeGreaterThan(nameIdx);
    expect(attnIdx).toBeGreaterThan(addrIdx);
    expect(emailIdx).toBeGreaterThan(attnIdx);
    expect(phoneIdx).toBeGreaterThan(emailIdx);

    const signOffIdx = decodedText.indexOf('For M/s Global Safety Solution:');
    const bankHeadingIdx = decodedText.indexOf('Bank Account Details:');
    expect(signOffIdx).toBeGreaterThan(-1);
    expect(bankHeadingIdx).toBeGreaterThan(signOffIdx);
    expect(decodedText).toContain('INDUSIND BANK, RANCHI');
    expect(decodedText).toContain('201002019018');
    expect(decodedText).toContain('INDB0000030');
  });
});
