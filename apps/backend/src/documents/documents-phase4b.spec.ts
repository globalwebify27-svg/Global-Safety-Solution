import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as crypto from 'crypto';
import { Reflector } from '@nestjs/core';

jest.mock('uuid', () => ({
  v4: () => crypto.randomUUID(),
}));

import { LocalStorageService } from '../common/services/local-storage.service';
import { DocumentsService } from './documents.service';
import { DocumentsController } from './documents.controller';
import { parseCertificateMetadata } from './certificate-extractor.util';
import { PERMISSIONS_KEY } from '../auth/decorators/permissions.decorator';

function buildRealCertificatePdf(lines: string[]): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const PDFDocument = require('pdfkit');
    const doc = new PDFDocument({ size: 'A4', margin: 40 });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.font('Helvetica-Bold').fontSize(14).text(lines[0] || 'Certificate');
    doc.moveDown(0.5);
    doc.font('Helvetica').fontSize(11);
    for (const line of lines.slice(1)) {
      doc.text(line);
    }
    doc.end();
  });
}

describe('Phase 4B: Smart Single & Bulk Historical Upload (Tier 1 Extraction)', () => {
  let tmpDir: string;
  let localStorageService: LocalStorageService;
  let clientStore: Map<string, any>;
  let projectStore: Map<string, any>;
  let docStore: Map<string, any>;
  let complianceStore: Map<string, any>;
  let mockPrisma: any;
  let documentsService: DocumentsService;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gss-phase4b-test-'));
    process.env.PERSISTENT_UPLOAD_DIR = tmpDir;

    localStorageService = new LocalStorageService();
    clientStore = new Map([
      ['cli-bhi', { id: 'cli-bhi', name: 'Bharat Heavy Industries Pvt. Ltd.' }],
    ]);
    projectStore = new Map([
      ['proj-sms', { id: 'proj-sms', name: 'Steel Melting Shop', client_id: 'cli-bhi' }],
    ]);
    docStore = new Map([
      [
        'doc-existing',
        {
          id: 'doc-existing',
          name: 'Existing Cert',
          certificate_number: 'GSS/2022/0999',
          client_id: 'cli-bhi',
        },
      ],
    ]);
    complianceStore = new Map();

    mockPrisma = {
      client: {
        findMany: jest.fn(async () => Array.from(clientStore.values())),
        findUnique: jest.fn(async ({ where }: any) => clientStore.get(where.id) || null),
      },
      project: {
        findMany: jest.fn(async () => Array.from(projectStore.values())),
        findUnique: jest.fn(async ({ where }: any) => projectStore.get(where.id) || null),
      },
      lead: { findUnique: jest.fn(async () => null) },
      user: { findUnique: jest.fn(async () => ({ id: 'admin-1', is_active: true })) },
      document: {
        findMany: jest.fn(async ({ where }: any = {}) => {
          const all = Array.from(docStore.values());
          if (where?.certificate_number?.not === null) {
            return all.filter((d) => Boolean(d.certificate_number));
          }
          return all;
        }),
        create: jest.fn(async ({ data }: any) => {
          const id = `doc-${docStore.size + 1}`;
          const rec = { id, created_at: new Date(), updated_at: new Date(), ...data };
          docStore.set(id, rec);
          return rec;
        }),
      },
      compliance: {
        findMany: jest.fn(async () => Array.from(complianceStore.values())),
        findFirst: jest.fn(async () => null),
        findUnique: jest.fn(async ({ where }: any) => complianceStore.get(where.id) || null),
        create: jest.fn(async ({ data }: any) => {
          const id = `comp-${complianceStore.size + 1}`;
          const rec = { id, ...data };
          complianceStore.set(id, rec);
          return rec;
        }),
      },
      complianceLog: {
        create: jest.fn(async ({ data }: any) => data),
      },
    };

    documentsService = new DocumentsService(
      mockPrisma,
      localStorageService,
      {} as any,
      {} as any,
    );
  });

  afterEach(() => {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // Ignore temp cleanup warnings
    }
  });

  it('extracts certificate fields from PDFKit buffer and matches existing client & project cleanly', async () => {
    const pdfBuf = await buildRealCertificatePdf([
      'Load Test Certificate of Overhead Crane',
      'Certificate No: GSS/2023/0881',
      'Issued To: M/s Bharat Heavy Industries Pvt Ltd',
      'Project: Steel Melting Shop',
      'Issuing Authority: Global Safety Solution',
      'Issue Date: 15/05/2023',
      'Valid Upto: 14/05/2024',
      'Notification Lead Days: 45',
    ]);

    const parsed = await parseCertificateMetadata({
      buffer: pdfBuf,
      originalName: 'overhead_crane_2023.pdf',
      mimetype: 'application/pdf',
      clients: Array.from(clientStore.values()),
      projects: Array.from(projectStore.values()),
    });

    expect(parsed.extraction_mode).toBe('PDF_TEXT');
    expect(parsed.certificate_name).toBe('Load Test Certificate of Overhead Crane');
    expect(parsed.certificate_number).toBe('GSS/2023/0881');
    expect(parsed.certificate_type).toBe('TPI Lifting');
    expect(parsed.issuing_authority).toBe('Global Safety Solution');
    expect(parsed.notification_lead_days).toBe(45);
    expect(parsed.client_match_status).toBe('MATCHED');
    expect(parsed.client_id).toBe('cli-bhi');
    expect(parsed.project_id).toBe('proj-sms');
    expect(parsed.issue_date).toBe('2023-05-15');
    expect(parsed.expiry_date).toBe('2024-05-14');
    expect(parsed.computed_status).toBe('EXPIRED');
  });

  it('flags missing website clients cleanly for inline creation in preview list', async () => {
    const pdfBuf = await buildRealCertificatePdf([
      'Fire Safety Certificate',
      'Certificate No: FIRE/2024/112',
      'Client Name: New Omega Logistics Ltd',
      'Issue Date: 01/01/2024',
      'Valid Till: 31/12/2024',
    ]);

    const parsed = await parseCertificateMetadata({
      buffer: pdfBuf,
      originalName: 'omega_fire.pdf',
      mimetype: 'application/pdf',
      clients: Array.from(clientStore.values()),
      projects: Array.from(projectStore.values()),
    });

    expect(parsed.client_match_status).toBe('NOT_FOUND');
    expect(parsed.client_id).toBe('');
    expect(parsed.detected_client_name).toBe('New Omega Logistics Ltd');
    expect(parsed.warnings.some((w) => w.includes('not found in the website registry'))).toBe(
      true,
    );
  });

  it('runs parse-preview without persisting files/DB and handles duplicates + invalid files safely', async () => {
    const dupPdf = await buildRealCertificatePdf([
      'Safety Certificate',
      'Certificate No: GSS/2022/0999',
      'Issue Date: 01/06/2022',
      'Valid Upto: 31/05/2023',
    ]);
    const exeBuf = Buffer.from('MZ\x90\x00invalid-executable');

    const preview = await documentsService.parseHistoricalCertificatePreview([
      {
        buffer: dupPdf,
        originalname: 'dup_2022.pdf',
        mimetype: 'application/pdf',
        size: dupPdf.length,
      },
      {
        buffer: exeBuf,
        originalname: 'malware.exe',
        mimetype: 'application/octet-stream',
        size: exeBuf.length,
      },
    ]);

    expect(preview.total).toBe(2);
    expect(preview.items[0].valid).toBe(true);
    expect(preview.items[0].is_duplicate).toBe(true);
    expect(preview.items[1].valid).toBe(false);
    expect(preview.items[1].error).toBeDefined();
    // Ensure parse-preview created 0 DB rows
    expect(docStore.size).toBe(1);
    expect(complianceStore.size).toBe(0);
  });

  it('commits valid rows independently in bulkUploadHistoricalCertificates and rolls back failed files', async () => {
    const pdf1 = await buildRealCertificatePdf([
      'Crane Cert 2024',
      'Certificate No: GSS/2024/555',
    ]);
    const pdf2 = await buildRealCertificatePdf([
      'Bad Dates Cert',
      'Certificate No: GSS/2024/666',
    ]);

    const res = await documentsService.bulkUploadHistoricalCertificates(
      [
        { buffer: pdf1, originalname: 'crane_2024.pdf', mimetype: 'application/pdf', size: pdf1.length },
        { buffer: pdf2, originalname: 'bad_dates.pdf', mimetype: 'application/pdf', size: pdf2.length },
      ],
      [
        {
          certificate_name: 'Crane Cert 2024',
          file_type: 'PDF',
          certificate_number: 'GSS/2024/555',
          certificate_type: 'TPI Lifting',
          issuing_authority: 'Global Safety Solution',
          notification_lead_days: 30,
          client_id: 'cli-bhi',
          project_id: 'proj-sms',
          issue_date: '2024-01-01',
          expiry_date: '2024-12-31',
        },
        {
          certificate_name: 'Bad Dates Cert',
          file_type: 'PDF',
          certificate_number: 'GSS/2024/666',
          client_id: 'cli-bhi',
          issue_date: '2025-05-01',
          expiry_date: '2024-01-01',
        },
      ],
      'admin-1',
    );

    expect(res.total).toBe(2);
    expect(res.succeeded_count).toBe(1);
    expect(res.failed_count).toBe(1);
    expect(res.failed[0].error).toContain('Expiry date cannot be earlier');
    expect(complianceStore.size).toBe(1);
  });

  it('enforces @Permissions metadata on historical-certificate batch routes', () => {
    const reflector = new Reflector();
    expect(
      reflector.get<string[]>(
        PERMISSIONS_KEY,
        DocumentsController.prototype.parseHistoricalCertificatePreview,
      ),
    ).toEqual(expect.arrayContaining(['CREATE_DOCUMENT', 'MANAGE_COMPLIANCE']));
    expect(
      reflector.get<string[]>(
        PERMISSIONS_KEY,
        DocumentsController.prototype.bulkUploadHistoricalCertificates,
      ),
    ).toEqual(expect.arrayContaining(['CREATE_DOCUMENT', 'MANAGE_COMPLIANCE']));
  });
});
