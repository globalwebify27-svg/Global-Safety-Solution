import * as crypto from 'crypto';

jest.mock('uuid', () => ({
  v4: () => crypto.randomUUID(),
}));

import { computeExpiryDate, toIstDateString } from '../common/utils/date-utils';
import { DocumentsService } from './documents.service';
import { CertificatesService } from '../certificates/certificates.service';

describe('Phase 3 & 4: Certificate Expiry Calculation & Digital Vault Template Names', () => {
  let docStore: Map<string, any>;
  let certStore: Map<string, any>;
  let templateStore: Map<string, any>;
  let complianceStore: Map<string, any>;
  let itemStore: Map<string, any>;
  let clientStore: Map<string, any>;
  let projectStore: Map<string, any>;
  let auditLogStore: any[];
  let mockPrisma: any;
  let mockCertificatesService: any;
  let documentsService: DocumentsService;
  let certificatesService: CertificatesService;

  beforeEach(() => {
    docStore = new Map();
    certStore = new Map();
    templateStore = new Map([
      [
        'tpl-pv',
        { id: 'tpl-pv', name: 'FORM NO. 8 - Pressure Vessel Examination' },
      ],
      [
        'tpl-lift',
        { id: 'tpl-lift', name: 'FORM NO. 11 - Lifting Machine & Tackle' },
      ],
    ]);
    complianceStore = new Map();
    itemStore = new Map([
      [
        'item-1',
        {
          id: 'item-1',
          description: 'Air Receiver',
          cert_template_id: 'tpl-pv',
          cert_test_date: new Date('2026-12-22T00:00:00.000Z'),
          cert_expiry_date: new Date('2027-12-21T00:00:00.000Z'),
        },
      ],
      [
        'item-2',
        {
          id: 'item-2',
          description: 'Electrical Hoist',
          cert_template_id: 'tpl-lift',
          cert_test_date: new Date('2026-12-22T00:00:00.000Z'),
          cert_expiry_date: new Date('2027-06-21T00:00:00.000Z'),
        },
      ],
    ]);
    clientStore = new Map([
      [
        'cli-1',
        {
          id: 'cli-1',
          name: 'Shalimar Pellet Feeds Ltd',
          industry: 'Manufacturing',
          city: 'Muzaffarpur',
          projects: [
            { id: 'proj-1', name: 'Project: GSS/SPFL/QUOT/275/2026', description: 'Safety Audit', status: 'ONGOING' },
          ],
        },
      ],
    ]);
    projectStore = new Map([
      ['proj-1', { id: 'proj-1', name: 'Project: GSS/SPFL/QUOT/275/2026', client_id: 'cli-1' }],
    ]);
    auditLogStore = [];

    certStore.set('cert-1', {
      id: 'cert-1',
      inspection_id: 'insp-1',
      inspection_item_id: 'item-1',
      certificate_no: 'GSS/31AF/2026',
      issue_date: new Date('2026-12-22T00:00:00.000Z'),
      expiry_date: new Date('2027-12-21T00:00:00.000Z'),
      validity_period: '1 Year',
      status: 'ACTIVE',
      pdf_url: '/certificates/cert-1/pdf',
      metadata: JSON.stringify({ template_id: 'tpl-pv', field_values: {} }),
      inspection_item: itemStore.get('item-1'),
      inspection: {
        id: 'insp-1',
        client_id: 'cli-1',
        project_id: 'proj-1',
        status: 'COMPLETED',
        client: clientStore.get('cli-1'),
        work_order: { project_id: 'proj-1' },
      },
    });

    certStore.set('cert-2', {
      id: 'cert-2',
      inspection_id: 'insp-1',
      inspection_item_id: 'item-2',
      certificate_no: 'GSS/SPFL/EH/01/2026',
      issue_date: new Date('2026-12-22T00:00:00.000Z'),
      expiry_date: new Date('2027-06-21T00:00:00.000Z'),
      validity_period: '6 Months',
      status: 'ACTIVE',
      pdf_url: '/certificates/cert-2/pdf',
      metadata: JSON.stringify({ field_values: {} }), // template_id missing here -> fallback to inspection_item.cert_template_id
      inspection_item: itemStore.get('item-2'),
      inspection: {
        id: 'insp-1',
        client_id: 'cli-1',
        project_id: 'proj-1',
        status: 'COMPLETED',
        client: clientStore.get('cli-1'),
        work_order: { project_id: 'proj-1' },
      },
    });

    docStore.set('doc-1', {
      id: 'doc-1',
      name: 'SHALIMAR PALLET FEEDS LTD - Certificate GSS/31AF/2026',
      file_url: '/certificates/cert-1/pdf',
      file_type: 'PDF',
      file_size: 102400,
      category: 'CERTIFICATE',
      client_id: 'cli-1',
      project_id: 'proj-1',
      test_date: new Date('2026-12-22T00:00:00.000Z'),
      expiry_date: new Date('2027-12-21T00:00:00.000Z'),
      notes: 'Certificate No. GSS/31AF/2026 | Status: ACTIVE',
      created_at: new Date('2026-12-22T00:00:00.000Z'),
      updated_at: new Date('2026-12-22T00:00:00.000Z'),
      client: clientStore.get('cli-1'),
      project: projectStore.get('proj-1'),
    });

    docStore.set('doc-2', {
      id: 'doc-2',
      name: 'SHALIMAR PALLET FEEDS LTD - Certificate GSS/SPFL/EH/01/2026',
      file_url: '/certificates/cert-2/pdf',
      file_type: 'PDF',
      file_size: 102400,
      category: 'CERTIFICATE',
      client_id: 'cli-1',
      project_id: 'proj-1',
      test_date: new Date('2026-12-22T00:00:00.000Z'),
      expiry_date: new Date('2027-06-21T00:00:00.000Z'),
      notes: 'Certificate No. GSS/SPFL/EH/01/2026 | Status: ACTIVE',
      created_at: new Date('2026-12-22T00:00:00.000Z'),
      updated_at: new Date('2026-12-22T00:00:00.000Z'),
      client: clientStore.get('cli-1'),
      project: projectStore.get('proj-1'),
    });

    docStore.set('doc-legacy', {
      id: 'doc-legacy',
      name: 'Legacy External Audit Certificate',
      file_url: '/public/uploads/legacy.pdf',
      file_type: 'PDF',
      file_size: 51200,
      category: 'CERTIFICATE',
      certificate_number: 'LEG/2025/009',
      certificate_type: null,
      client_id: 'cli-1',
      project_id: 'proj-1',
      test_date: new Date('2025-01-10T00:00:00.000Z'),
      expiry_date: new Date('2026-01-09T00:00:00.000Z'),
      notes: 'Legacy upload',
      created_at: new Date('2025-01-10T00:00:00.000Z'),
      updated_at: new Date('2025-01-10T00:00:00.000Z'),
      client: clientStore.get('cli-1'),
      project: projectStore.get('proj-1'),
    });

    complianceStore.set('comp-1', {
      id: 'comp-1',
      client_id: 'cli-1',
      compliance_type: 'Safety Certificate',
      reference_number: 'GSS/31AF/2026',
      issue_date: new Date('2026-12-22T00:00:00.000Z'),
      expiry_date: new Date('2027-12-21T00:00:00.000Z'),
      status: 'ACTIVE',
    });

    mockPrisma = {
      $transaction: jest.fn(async (cb: any) => cb(mockPrisma)),
      user: {
        findUnique: jest.fn(async () => ({
          id: 'admin-1',
          name: 'Admin',
          email: 'admin@globalsafety.com',
          is_active: true,
          roles: [{ role: { name: 'SUPER_ADMIN' } }],
        })),
      },
      client: {
        findUnique: jest.fn(async ({ where }: any) => clientStore.get(where.id) || null),
        findMany: jest.fn(async () => Array.from(clientStore.values())),
      },
      project: {
        findUnique: jest.fn(async ({ where }: any) => projectStore.get(where.id) || null),
      },
      certificate: {
        findMany: jest.fn(async () => Array.from(certStore.values())),
        findUnique: jest.fn(async ({ where }: any) => certStore.get(where.id) || null),
        findFirst: jest.fn(async ({ where }: any) => {
          return (
            Array.from(certStore.values()).find((c) => {
              if (where?.OR) {
                return where.OR.some(
                  (cond: any) =>
                    (cond.certificate_no && typeof cond.certificate_no === 'string' && c.certificate_no === cond.certificate_no) ||
                    (cond.certificate_no?.contains && c.certificate_no?.includes(cond.certificate_no.contains)),
                );
              }
              return false;
            }) || null
          );
        }),
        update: jest.fn(async ({ where, data }: any) => {
          const existing = certStore.get(where.id);
          const updated = { ...existing, ...data, updated_at: new Date() };
          certStore.set(where.id, updated);
          return updated;
        }),
      },
      certificateTemplate: {
        findMany: jest.fn(async () => Array.from(templateStore.values())),
      },
      document: {
        findMany: jest.fn(async () => Array.from(docStore.values())),
        findUnique: jest.fn(async ({ where }: any) => docStore.get(where.id) || null),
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
        count: jest.fn(async () => docStore.size),
        update: jest.fn(async ({ where, data }: any) => {
          const existing = docStore.get(where.id);
          const updated = { ...existing, ...data, updated_at: new Date() };
          docStore.set(where.id, updated);
          return updated;
        }),
      },
      inspectionItem: {
        update: jest.fn(async ({ where, data }: any) => {
          const existing = itemStore.get(where.id);
          const updated = { ...existing, ...data };
          itemStore.set(where.id, updated);
          return updated;
        }),
      },
      compliance: {
        findMany: jest.fn(async () => Array.from(complianceStore.values())),
        findFirst: jest.fn(async ({ where }: any) => {
          return (
            Array.from(complianceStore.values()).find(
              (c) =>
                (!where?.client_id || c.client_id === where.client_id) &&
                (!where?.reference_number || c.reference_number === where.reference_number),
            ) || null
          );
        }),
        findUnique: jest.fn(async ({ where }: any) => complianceStore.get(where.id) || null),
        update: jest.fn(async ({ where, data }: any) => {
          const existing = complianceStore.get(where.id);
          const updated = { ...existing, ...data };
          complianceStore.set(where.id, updated);
          return updated;
        }),
        updateMany: jest.fn(async ({ where, data }: any) => {
          for (const [k, c] of complianceStore.entries()) {
            if (c.client_id === where.client_id && c.reference_number === where.reference_number) {
              complianceStore.set(k, { ...c, ...data });
            }
          }
          return { count: 1 };
        }),
      },
      certificateAuditLog: {
        create: jest.fn(async ({ data }: any) => {
          auditLogStore.push(data);
          return data;
        }),
      },
    };

    mockCertificatesService = {
      regeneratePdfFromSnapshot: jest.fn(async () => Buffer.from('%PDF-1.4')),
    };

    documentsService = new DocumentsService(
      mockPrisma,
      {} as any,
      {} as any,
      mockCertificatesService,
    );

    certificatesService = new CertificatesService(
      mockPrisma,
      { getCertificateConfiguration: jest.fn(async () => ({})) } as any,
      {} as any,
    );
    jest
      .spyOn(certificatesService, 'regeneratePdfFromSnapshot')
      .mockResolvedValue(Buffer.from('%PDF-1.4'));
  });

  it('PHASE3-01: computes exact Issue Date + Validity Period - 1 Day across all validity periods and month-end boundaries', () => {
    expect(toIstDateString(computeExpiryDate('2026-12-22', '1 Year'))).toBe('2027-12-21');
    expect(toIstDateString(computeExpiryDate('2026-12-22', '1y'))).toBe('2027-12-21');
    expect(toIstDateString(computeExpiryDate('2026-12-22', '2 Years'))).toBe('2028-12-21');
    expect(toIstDateString(computeExpiryDate('2026-12-22', '3 Years'))).toBe('2029-12-21');
    expect(toIstDateString(computeExpiryDate('2026-12-19', '6 Months'))).toBe('2027-06-18');
    expect(toIstDateString(computeExpiryDate('2026-12-19', '1/2y'))).toBe('2027-06-18');
    // Month-end clamping: Aug 31 + 6 months -> Feb 28 - 1 day = Feb 27
    expect(toIstDateString(computeExpiryDate('2026-08-31', '6 Months'))).toBe('2027-02-27');
    // Timestamp with IST timezone offset preserved accurately
    expect(toIstDateString(computeExpiryDate('2026-12-22T00:00:00+05:30', '1 Year'))).toBe('2027-12-21');
  });

  it('PHASE3-02: editCertificate recalculates expiry date when validity_period changes even if stale expiry_date is sent, and syncs Compliance + PDF', async () => {
    await documentsService.editCertificate(
      'doc-1',
      {
        issue_date: '2026-12-22',
        validity_period: '6 Months',
        expiry_date: '2027-12-21', // stale old expiry from un-updated form
        reason: 'Changed validity period to 6 months',
      },
      { userId: 'admin-1' },
    );

    const updatedDoc = docStore.get('doc-1');
    const updatedCert = certStore.get('cert-1');
    const updatedItem = itemStore.get('item-1');
    const updatedComp = complianceStore.get('comp-1');

    expect(toIstDateString(updatedDoc.expiry_date)).toBe('2027-06-21');
    expect(toIstDateString(updatedCert.expiry_date)).toBe('2027-06-21');
    expect(updatedCert.validity_period).toBe('6 Months');
    expect(toIstDateString(updatedItem.cert_expiry_date)).toBe('2027-06-21');
    expect(toIstDateString(updatedComp.expiry_date)).toBe('2027-06-21');
    expect(mockCertificatesService.regeneratePdfFromSnapshot).toHaveBeenCalledWith('cert-1');
  });

  it('PHASE3-03: CertificatesService.update recalculates expiry_date when validity_period changes and syncs Vault & Compliance', async () => {
    await certificatesService.update('cert-1', {
      issue_date: '2026-12-22',
      validity_period: '2y',
    });

    const updatedCert = certStore.get('cert-1');
    const updatedDoc = docStore.get('doc-1');
    const updatedComp = complianceStore.get('comp-1');

    expect(toIstDateString(updatedCert.expiry_date)).toBe('2028-12-21');
    expect(toIstDateString(updatedDoc.expiry_date)).toBe('2028-12-21');
    expect(toIstDateString(updatedComp.expiry_date)).toBe('2028-12-21');
  });

  it('PHASE4-01: Digital Vault resolves actual Certificate Template name from metadata or inspection_item and preserves legacy fallback', async () => {
    const result = await documentsService.getVaultHierarchy({ userId: 'admin-1' });
    expect(result.hierarchy).toHaveLength(1);

    const certs = result.hierarchy[0].projects[0].certificates;
    const cert1 = certs.find((c: any) => c.certificate_number === 'GSS/31AF/2026');
    const cert2 = certs.find((c: any) => c.certificate_number === 'GSS/SPFL/EH/01/2026');
    const legacy = certs.find((c: any) => c.certificate_number === 'LEG/2025/009');

    expect(cert1.template_name).toBe('FORM NO. 8 - Pressure Vessel Examination');
    expect(cert1.certificate_type).toBe('FORM NO. 8 - Pressure Vessel Examination');

    expect(cert2.template_name).toBe('FORM NO. 11 - Lifting Machine & Tackle');
    expect(cert2.certificate_type).toBe('FORM NO. 11 - Lifting Machine & Tackle');

    expect(legacy.template_name).toBe('Safety Certificate');
    expect(legacy.certificate_type).toBe('Safety Certificate');
  });
});
