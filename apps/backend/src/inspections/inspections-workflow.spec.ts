import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BadRequestException } from '@nestjs/common';

jest.mock('uuid', () => ({
  v4: () => crypto.randomUUID(),
}));

import { InspectionsService } from './inspections.service';
import { CertificatesService } from '../certificates/certificates.service';
import { SettingsService } from '../settings/settings.service';
import { LocalStorageService } from '../common/services/local-storage.service';
import { DocumentsService } from '../documents/documents.service';

describe('Inspection & Certificate Workflow Integrity', () => {
  let tmpDir: string;
  let inspectionStore: Map<string, any>;
  let itemStore: Map<string, any>;
  let certStore: Map<string, any>;
  let docStore: Map<string, any>;
  let compStore: Map<string, any>;
  let projectStore: Map<string, any>;
  let mockPrisma: any;
  let storageService: LocalStorageService;
  let settingsService: SettingsService;
  let certificatesService: CertificatesService;
  let inspectionsService: InspectionsService;
  let documentsService: DocumentsService;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gss-insp-wf-'));
    process.env.PERSISTENT_UPLOAD_DIR = tmpDir;

    inspectionStore = new Map([
      [
        'insp-equip',
        {
          id: 'insp-equip',
          client_id: 'client-1',
          project_id: 'proj-1',
          engineer_id: 'eng-1',
          status: 'IN_PROGRESS',
          remarks: null,
          client: { id: 'client-1', name: 'Acme Global', city: 'Pune', email: null },
          engineer: { id: 'eng-1', name: 'Ashok Kumar', email: 'eng@test.com' },
          work_order: { id: 'wo-1', work_order_no: 'WO-100', project_id: 'proj-1', service_product: { name: 'TPI Lifting' } },
        },
      ],
      [
        'insp-legacy',
        {
          id: 'insp-legacy',
          client_id: 'client-1',
          project_id: 'proj-1',
          engineer_id: 'eng-1',
          status: 'IN_PROGRESS',
          remarks: null,
          client: { id: 'client-1', name: 'Acme Global', city: 'Pune', email: null },
          engineer: { id: 'eng-1', name: 'Ashok Kumar', email: 'eng@test.com' },
          work_order: { id: 'wo-2', work_order_no: 'WO-101', project_id: 'proj-1', service_product: { name: 'Safety Audit' } },
        },
      ],
    ]);

    itemStore = new Map([
      [
        'item-equip-1',
        {
          id: 'item-equip-1',
          inspection_id: 'insp-equip',
          description: 'Chain Pulley Block',
          status: 'PASS',
          cert_ref_no: 'GSS/AMP/6255/TEST',
          cert_template_id: 'tpl-1',
          cert_template_fields: JSON.stringify({ eqpt_name: 'Chain Pulley Block' }),
          cert_test_date: new Date('2026-12-07'),
          cert_expiry_date: new Date('2027-12-06'),
          cert_competency_no: '663',
          sort_order: 0,
        },
      ],
      [
        'item-legacy-1',
        {
          id: 'item-legacy-1',
          inspection_id: 'insp-legacy',
          description: 'General Safety Check',
          status: 'PASS',
          cert_ref_no: null,
          cert_template_id: null,
          cert_template_fields: null,
          sort_order: 0,
        },
      ],
    ]);

    certStore = new Map();
    docStore = new Map();
    compStore = new Map();
    projectStore = new Map([['proj-1', { id: 'proj-1', name: 'QT-2026-30', client_id: 'client-1', stage: 'INSPECTION_SCHEDULED' }]]);

    mockPrisma = {
      systemSetting: {
        findMany: jest.fn(async () => []),
        findUnique: jest.fn(async () => null),
      },
      auditLog: {
        create: jest.fn(async ({ data }: any) => data),
      },
      project: {
        findUnique: jest.fn(async ({ where }: any) => projectStore.get(where.id) || null),
        update: jest.fn(async ({ where, data }: any) => {
          const updated = { ...projectStore.get(where.id), ...data };
          projectStore.set(where.id, updated);
          return updated;
        }),
      },
      projectActivity: {
        create: jest.fn(async ({ data }: any) => data),
      },
      client: {
        findUnique: jest.fn(async () => ({ id: 'client-1', name: 'Acme Global', city: 'Pune' })),
      },
      user: {
        findUnique: jest.fn(async () => ({ id: 'eng-1', name: 'Ashok Kumar' })),
      },
      inspection: {
        findUnique: jest.fn(async ({ where }: any) => {
          const insp = inspectionStore.get(where.id);
          if (!insp) return null;
          const items = Array.from(itemStore.values()).filter((it) => it.inspection_id === insp.id);
          const certificates = Array.from(certStore.values()).filter((c) => c.inspection_id === insp.id);
          return { ...insp, items, certificates };
        }),
        update: jest.fn(async ({ where, data }: any) => {
          const existing = inspectionStore.get(where.id);
          const updated = { ...existing, ...data };
          inspectionStore.set(where.id, updated);
          const items = Array.from(itemStore.values()).filter((it) => it.inspection_id === updated.id);
          return { ...updated, items };
        }),
      },
      inspectionItem: {
        findUnique: jest.fn(async ({ where }: any) => itemStore.get(where.id) || null),
      },
      certificateTemplate: {
        findUnique: jest.fn(async () => null),
      },
      certificate: {
        findFirst: jest.fn(async ({ where }: any) => {
          return (
            Array.from(certStore.values()).find(
              (c) =>
                (!where?.inspection_id || c.inspection_id === where.inspection_id) &&
                (!where?.inspection_item_id || c.inspection_item_id === where.inspection_item_id),
            ) || null
          );
        }),
        findUnique: jest.fn(async ({ where }: any) => {
          if (where.id) {
            const c = certStore.get(where.id);
            if (!c) return null;
            return {
              ...c,
              inspection: inspectionStore.get(c.inspection_id),
              inspection_item: c.inspection_item_id ? itemStore.get(c.inspection_item_id) : null,
            };
          }
          if (where.certificate_no) {
            return Array.from(certStore.values()).find((c) => c.certificate_no === where.certificate_no) || null;
          }
          if (where.inspection_item_id) {
            return Array.from(certStore.values()).find((c) => c.inspection_item_id === where.inspection_item_id) || null;
          }
          return null;
        }),
        findMany: jest.fn(async ({ where }: any = {}) => {
          const all = Array.from(certStore.values()).filter(
            (c) => !where?.inspection_id || c.inspection_id === where.inspection_id,
          );
          return all.map((c) => ({
            ...c,
            inspection: inspectionStore.get(c.inspection_id) || null,
            inspection_item: c.inspection_item_id ? itemStore.get(c.inspection_item_id) : null,
          }));
        }),
        create: jest.fn(async ({ data }: any) => {
          const id = data.id || `cert-${certStore.size + 1}`;
          const rec = {
            id,
            status: 'ACTIVE',
            pdf_url: null,
            created_at: new Date(),
            updated_at: new Date(),
            ...data,
          };
          certStore.set(id, rec);
          return {
            ...rec,
            inspection: inspectionStore.get(rec.inspection_id) || null,
          };
        }),
        update: jest.fn(async ({ where, data }: any) => {
          const rec = { ...certStore.get(where.id), ...data };
          certStore.set(where.id, rec);
          return rec;
        }),
        deleteMany: jest.fn(async ({ where }: any) => {
          for (const [k, v] of certStore.entries()) {
            if (!where?.inspection_id || v.inspection_id === where.inspection_id) {
              certStore.delete(k);
            }
          }
          return { count: 1 };
        }),
      },
      document: {
        findFirst: jest.fn(async ({ where }: any) => {
          return (
            Array.from(docStore.values()).find((d) =>
              where?.OR?.some(
                (cond: any) =>
                  (cond.file_url && d.file_url === cond.file_url) ||
                  (cond.notes?.contains && d.notes?.includes(cond.notes.contains)),
              ),
            ) || null
          );
        }),
        create: jest.fn(async ({ data }: any) => {
          const id = `doc-${docStore.size + 1}`;
          const rec = { id, created_at: new Date(), updated_at: new Date(), ...data };
          docStore.set(id, rec);
          return rec;
        }),
        update: jest.fn(async ({ where, data }: any) => {
          const rec = { ...docStore.get(where.id), ...data };
          docStore.set(where.id, rec);
          return rec;
        }),
        deleteMany: jest.fn(async ({ where }: any) => {
          for (const [k, d] of docStore.entries()) {
            const catOk = !where?.category || d.category === where.category;
            const fileOk = !where?.file_url || d.file_url === where.file_url;
            const orOk =
              !where?.OR ||
              where.OR.some(
                (cond: any) =>
                  (cond.file_url && d.file_url === cond.file_url) ||
                  (cond.notes?.contains && d.notes?.includes(cond.notes.contains)),
              );
            if (catOk && fileOk && orOk) {
              docStore.delete(k);
            }
          }
          return { count: 1 };
        }),
      },
      compliance: {
        findFirst: jest.fn(async ({ where }: any) => {
          return (
            Array.from(compStore.values()).find(
              (c) => c.client_id === where.client_id && c.reference_number === where.reference_number,
            ) || null
          );
        }),
        create: jest.fn(async ({ data }: any) => {
          const id = `comp-${compStore.size + 1}`;
          const rec = { id, ...data };
          compStore.set(id, rec);
          return rec;
        }),
        update: jest.fn(async ({ where, data }: any) => {
          const rec = { ...compStore.get(where.id), ...data };
          compStore.set(where.id, rec);
          return rec;
        }),
        deleteMany: jest.fn(async ({ where }: any) => {
          for (const [k, c] of compStore.entries()) {
            if (!where?.reference_number || c.reference_number === where.reference_number) {
              compStore.delete(k);
            }
          }
          return { count: 1 };
        }),
      },
      $transaction: jest.fn(async (cb: any) => cb(mockPrisma)),
    };

    const mockNotifications = {
      notifyAdmins: jest.fn(async () => {}),
      notifyUser: jest.fn(async () => {}),
      create: jest.fn(async () => {}),
    } as any;
    const mockTemplateEngine = {
      sendTemplatedEmail: jest.fn(async () => {}),
    } as any;

    storageService = new LocalStorageService();
    settingsService = new SettingsService(mockPrisma, storageService);
    certificatesService = new CertificatesService(mockPrisma, settingsService, storageService);
    // Avoid spawning pdfkit font loads in unit test by stubbing getOrGeneratePdf / generateCertificate
    jest.spyOn(certificatesService, 'getOrGeneratePdf').mockResolvedValue(Buffer.from('%PDF-1.4\n%%EOF'));

    inspectionsService = new InspectionsService(
      mockPrisma,
      mockNotifications,
      mockTemplateEngine,
      certificatesService,
      storageService,
    );
    jest.spyOn(inspectionsService, 'generateAllCertificatesPdf').mockResolvedValue(Buffer.from('%PDF-1.4\n%%EOF'));
    jest.spyOn(inspectionsService, 'generateCertificate').mockResolvedValue(Buffer.from('%PDF-1.4\n%%EOF'));

    documentsService = new DocumentsService(mockPrisma, storageService, mockTemplateEngine, certificatesService);
  });

  afterEach(() => {
    delete process.env.PERSISTENT_UPLOAD_DIR;
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup warnings
    }
  });

  it('blocks generating official certificates while inspection is still IN_PROGRESS', async () => {
    await expect(
      certificatesService.create({
        inspection_id: 'insp-equip',
        inspection_item_id: 'item-equip-1',
        certificate_no: 'GSS/AMP/6255/TEST',
        issue_date: '2026-12-07',
        validity_period: '1y',
      }),
    ).rejects.toThrow(BadRequestException);

    expect(certStore.size).toBe(0);
    expect(docStore.size).toBe(0);
    expect(compStore.size).toBe(0);
  });

  it('issues ONLY the equipment item certificate on Admin approve and never creates an extra GSS-YEAR-RANDOM certificate', async () => {
    await inspectionsService.approve('insp-equip');

    const certs = Array.from(certStore.values());
    const docs = Array.from(docStore.values());
    const comps = Array.from(compStore.values());

    expect(certs).toHaveLength(1);
    expect(certs[0].certificate_no).toBe('GSS/AMP/6255/TEST');
    expect(certs[0].inspection_item_id).toBe('item-equip-1');

    expect(docs).toHaveLength(1);
    expect(docs[0].name).toContain('GSS/AMP/6255/TEST');

    expect(comps).toHaveLength(1);
    expect(comps[0].reference_number).toBe('GSS/AMP/6255/TEST');

    // Syncing Digital Vault afterwards must NOT create any duplicate certificate
    await documentsService.syncExistingCertificatesToVault();
    expect(docStore.size).toBe(1);
  });

  it('preserves legacy inspection-level certificate generation when no item templates/refs exist', async () => {
    await inspectionsService.approve('insp-legacy');

    const certs = Array.from(certStore.values());
    const docs = Array.from(docStore.values());
    const comps = Array.from(compStore.values());

    expect(certs).toHaveLength(1);
    expect(certs[0].certificate_no).toMatch(/^GSS-20\d\d-[A-Z0-9]+$/);
    expect(docs).toHaveLength(1);
    expect(comps).toHaveLength(1);

    // Syncing Digital Vault afterwards must NOT create a duplicate
    await documentsService.syncExistingCertificatesToVault();
    expect(docStore.size).toBe(1);
  });

  it('cleans up Certificate, Compliance, and Digital Vault Document when status moves away from COMPLETED', async () => {
    await inspectionsService.approve('insp-equip');
    expect(certStore.size).toBe(1);
    expect(docStore.size).toBe(1);
    expect(compStore.size).toBe(1);

    await inspectionsService.update('insp-equip', { status: 'IN_PROGRESS' as any });
    expect(certStore.size).toBe(0);
    expect(docStore.size).toBe(0);
    expect(compStore.size).toBe(0);
  });

  it('does not sync certificates from unapproved inspections into Digital Vault', async () => {
    certStore.set('cert-unapproved', {
      id: 'cert-unapproved',
      inspection_id: 'insp-equip', // status is IN_PROGRESS
      certificate_no: 'GSS/UNAPPROVED/001',
      issue_date: new Date('2026-12-07'),
      expiry_date: new Date('2027-12-06'),
      status: 'ACTIVE',
      pdf_url: '/certificates/cert-unapproved/pdf',
    });

    await documentsService.syncExistingCertificatesToVault();
    expect(docStore.size).toBe(0);
  });
});
