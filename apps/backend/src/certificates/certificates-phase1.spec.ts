import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as crypto from 'crypto';
import { BadRequestException } from '@nestjs/common';

jest.mock('uuid', () => ({
  v4: () => crypto.randomUUID(),
}));
import { Reflector } from '@nestjs/core';
import { LocalStorageService } from '../common/services/local-storage.service';
import { SettingsService, CERT_CONFIG_KEYS } from '../settings/settings.service';
import { SettingsController } from '../settings/settings.controller';
import { CertificatesService } from './certificates.service';
import { CertificatesController } from './certificates.controller';
import { PERMISSIONS_KEY } from '../auth/decorators/permissions.decorator';

// Minimal valid 1x1 PNG generator with distinguishable chunk bytes
function makeTestPng(tagByte: number): Buffer {
  // Valid 1x1 RGBA PNG header + IHDR + IDAT + IEND (using real PNG binary structure)
  // Signature: 89 50 4E 47 0D 0A 1A 0A
  const base64PngA =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const base64PngB =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  return Buffer.from(tagByte === 1 ? base64PngA : base64PngB, 'base64');
}

describe('Phase 1: Dynamic Competent Person Signature & Stamp', () => {
  let tmpDir: string;
  let storageService: LocalStorageService;
  let settingsStore: Map<string, { key: string; value: string; category: string }>;
  let certStore: Map<string, any>;
  let docStore: Map<string, any>;
  let compStore: Map<string, any>;
  let auditStore: any[];
  let mockPrisma: any;
  let settingsService: SettingsService;
  let certificatesService: CertificatesService;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gss-phase1-test-'));
    process.env.PERSISTENT_UPLOAD_DIR = tmpDir;

    settingsStore = new Map();
    certStore = new Map();
    docStore = new Map();
    compStore = new Map();
    auditStore = [];

    mockPrisma = {
      systemSetting: {
        findMany: jest.fn(async ({ where }: any = {}) => {
          const all = Array.from(settingsStore.values());
          if (where?.key?.in) {
            return all.filter((r) => where.key.in.includes(r.key));
          }
          if (where?.NOT?.key?.startsWith) {
            return all.filter((r) => !r.key.startsWith(where.NOT.key.startsWith));
          }
          return all;
        }),
        findUnique: jest.fn(async ({ where }: any) => settingsStore.get(where.key) || null),
        upsert: jest.fn(async ({ where, create, update }: any) => {
          const existing = settingsStore.get(where.key);
          const next = existing
            ? { ...existing, ...update, updated_at: new Date() }
            : { id: `set-${settingsStore.size + 1}`, ...create, updated_at: new Date() };
          settingsStore.set(where.key, next);
          return next;
        }),
      },
      auditLog: {
        create: jest.fn(async ({ data }: any) => {
          auditStore.push(data);
          return data;
        }),
        findMany: jest.fn(async () => auditStore),
      },
      certificate: {
        findUnique: jest.fn(async ({ where }: any) => {
          if (where.id) return certStore.get(where.id) || null;
          if (where.certificate_no) {
            return Array.from(certStore.values()).find((c) => c.certificate_no === where.certificate_no) || null;
          }
          if (where.inspection_item_id) {
            return Array.from(certStore.values()).find((c) => c.inspection_item_id === where.inspection_item_id) || null;
          }
          return null;
        }),
        create: jest.fn(async ({ data }: any) => {
          const id = data.id || `cert-${certStore.size + 1}-0000-0000-000000000001`;
          const rec = {
            id,
            status: 'ACTIVE',
            pdf_url: null,
            created_at: new Date(),
            updated_at: new Date(),
            ...data,
            inspection: {
              id: data.inspection_id,
              client_id: 'client-1',
              project_id: 'proj-1',
              engineer_id: 'eng-1',
              client: { id: 'client-1', name: 'Acme Steel Ltd', city: 'Ranchi', billing_address: 'Ranchi' },
              work_order: { id: 'wo-1', work_order_no: 'WO-001', project_id: 'proj-1' },
            },
            inspection_item: null,
          };
          certStore.set(id, rec);
          return rec;
        }),
        update: jest.fn(async ({ where, data }: any) => {
          const existing = certStore.get(where.id);
          const updated = { ...existing, ...data, updated_at: new Date() };
          certStore.set(where.id, updated);
          return updated;
        }),
      },
      certificateTemplate: {
        findUnique: jest.fn(async () => null),
      },
      document: {
        findFirst: jest.fn(async ({ where }: any) => {
          return Array.from(docStore.values()).find((d) =>
            where?.OR?.some((cond: any) =>
              (cond.file_url && d.file_url === cond.file_url) ||
              (cond.notes?.contains && d.notes?.includes(cond.notes.contains)),
            ),
          ) || null;
        }),
        create: jest.fn(async ({ data }: any) => {
          const id = `doc-${docStore.size + 1}`;
          const rec = { id, ...data };
          docStore.set(id, rec);
          return rec;
        }),
        update: jest.fn(async ({ where, data }: any) => {
          const rec = { ...docStore.get(where.id), ...data };
          docStore.set(where.id, rec);
          return rec;
        }),
      },
      compliance: {
        findFirst: jest.fn(async ({ where }: any) => {
          return Array.from(compStore.values()).find(
            (c) => c.client_id === where.client_id && c.reference_number === where.reference_number,
          ) || null;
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
      },
      $transaction: jest.fn(async (cb: any) => cb(mockPrisma)),
    };

    storageService = new LocalStorageService();
    settingsService = new SettingsService(mockPrisma, storageService);
    certificatesService = new CertificatesService(mockPrisma, settingsService, storageService);
  });

  afterEach(() => {
    delete process.env.PERSISTENT_UPLOAD_DIR;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('validates image file types, magic bytes, and size limits on backend upload', async () => {
    await expect(
      settingsService.uploadCertificateAsset(
        { buffer: Buffer.from('MZ-evil-exe'), originalname: 'virus.exe', mimetype: 'application/octet-stream' },
        'signature',
      ),
    ).rejects.toThrow(BadRequestException);

    await expect(
      settingsService.uploadCertificateAsset(
        { buffer: Buffer.from('not-a-real-png'), originalname: 'fake.png', mimetype: 'image/png' },
        'signature',
      ),
    ).rejects.toThrow(BadRequestException);

    const oversized = Buffer.alloc(5 * 1024 * 1024 + 10, 0);
    await expect(
      settingsService.uploadCertificateAsset(
        { buffer: oversized, originalname: 'huge.png', mimetype: 'image/png' },
        'stamp',
      ),
    ).rejects.toThrow(BadRequestException);

    await expect(
      settingsService.uploadCertificateAsset(
        { buffer: makeTestPng(1), originalname: 'sig.png', mimetype: 'image/png' },
        'invalid-type',
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('reports clear validation warnings when signature or stamp is missing', async () => {
    const initial = await settingsService.getCertificateConfiguration();
    expect(initial.has_signature).toBe(false);
    expect(initial.has_stamp).toBe(false);
    expect(initial.warnings.length).toBe(2);

    const sig = await settingsService.uploadCertificateAsset(
      { buffer: makeTestPng(1), originalname: 'sig.png', mimetype: 'image/png' },
      'signature',
    );
    await settingsService.saveCertificateConfiguration({ signature_url: sig.url }, 'admin-1');

    const partial = await settingsService.getCertificateConfiguration();
    expect(partial.has_signature).toBe(true);
    expect(partial.has_stamp).toBe(false);
    expect(partial.warnings).toEqual(['Company official stamp has not been uploaded.']);
  });

  it('preserves Certificate A signature & stamp permanently after annual replacement for Certificate B', async () => {
    // Scenario A: First upload (Year 1)
    const sigA = await settingsService.uploadCertificateAsset(
      { buffer: makeTestPng(1), originalname: 'sigA.png', mimetype: 'image/png' },
      'signature',
    );
    const stampA = await settingsService.uploadCertificateAsset(
      { buffer: makeTestPng(1), originalname: 'stampA.png', mimetype: 'image/png' },
      'stamp',
    );

    await settingsService.saveCertificateConfiguration(
      {
        signature_url: sigA.url,
        stamp_url: stampA.url,
        competent_person_name: 'Er. Aqueel Ahmad',
        designation: 'Competent Person (2025)',
      },
      'admin-1',
    );

    const certA = await certificatesService.create({
      inspection_id: 'insp-1',
      certificate_no: 'GSS/2025/001',
      issue_date: '2025-01-15',
      validity_period: '1y',
    });

    expect(certA.signature_url).toBe(sigA.url);
    expect(certA.stamp_url).toBe(stampA.url);
    expect(certA.competent_person_name).toBe('Er. Aqueel Ahmad');
    expect(certA.competent_person_designation).toBe('Competent Person (2025)');

    const pdfABufferInitial = await certificatesService.getOrGeneratePdf(certA.id);
    expect(pdfABufferInitial.subarray(0, 4).toString()).toBe('%PDF');

    // Scenario B: Annual replacement (Year 2)
    const sigB = await settingsService.uploadCertificateAsset(
      { buffer: makeTestPng(2), originalname: 'sigB.png', mimetype: 'image/png' },
      'signature',
    );
    const stampB = await settingsService.uploadCertificateAsset(
      { buffer: makeTestPng(2), originalname: 'stampB.png', mimetype: 'image/png' },
      'stamp',
    );

    await settingsService.saveCertificateConfiguration(
      {
        signature_url: sigB.url,
        stamp_url: stampB.url,
        competent_person_name: 'Er. Priya Verma',
        designation: 'Chief Competent Person (2026)',
      },
      'admin-1',
    );

    // Asset A files must remain untouched on disk
    expect(storageService.readStoredAssetBuffer(sigA.url)).not.toBeNull();
    expect(storageService.readStoredAssetBuffer(stampA.url)).not.toBeNull();

    // Generate Certificate B with new assets
    const certB = await certificatesService.create({
      inspection_id: 'insp-2',
      certificate_no: 'GSS/2026/002',
      issue_date: '2026-01-15',
      validity_period: '1y',
    });

    expect(certB.signature_url).toBe(sigB.url);
    expect(certB.stamp_url).toBe(stampB.url);
    expect(certB.competent_person_name).toBe('Er. Priya Verma');

    const pdfBBuffer = await certificatesService.getOrGeneratePdf(certB.id);
    expect(pdfBBuffer.subarray(0, 4).toString()).toBe('%PDF');

    // Scenario C: Certificate A still resolves Asset A and Name A even if regenerated!
    const pdfARegenerated = await certificatesService.regeneratePdfFromSnapshot(certA.id);
    expect(pdfARegenerated.subarray(0, 4).toString()).toBe('%PDF');
    expect(certStore.get(certA.id).signature_url).toBe(sigA.url);
    expect(certStore.get(certA.id).stamp_url).toBe(stampA.url);
    expect(certStore.get(certA.id).competent_person_name).toBe('Er. Aqueel Ahmad');
    expect(pdfARegenerated.equals(pdfBBuffer)).toBe(false);
    expect(auditStore.some((a) => a.action === 'UPDATE_CERTIFICATE_CONFIG')).toBe(true);
  });

  it('enforces RBAC permissions on certificate configuration and certificate controllers', () => {
    const reflector = new Reflector();

    const uploadPerms = reflector.get<string[]>(
      PERMISSIONS_KEY,
      SettingsController.prototype.uploadCertificateAsset,
    );
    const savePerms = reflector.get<string[]>(
      PERMISSIONS_KEY,
      SettingsController.prototype.saveCertificateConfig,
    );
    const certCreatePerms = reflector.get<string[]>(
      PERMISSIONS_KEY,
      CertificatesController.prototype.create,
    );

    expect(uploadPerms).toEqual(['UPDATE_SETTING']);
    expect(savePerms).toEqual(['UPDATE_SETTING']);
    expect(certCreatePerms).toEqual(['MANAGE_INSPECTIONS', 'CREATE_DOCUMENT']);
  });
});
