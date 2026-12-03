import { Injectable, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { encrypt } from '../common/utils/crypto.util';
import { LocalStorageService } from '../common/services/local-storage.service';
import { v4 as uuidv4 } from 'uuid';

const SECRET_KEYS = [
  'whatsapp_zavu_api_key',
  'whatsapp_meta_access_token',
  'whatsapp_twilio_auth_token',
  'whatsapp_meta_app_secret',
];

export const CERT_CONFIG_KEYS = {
  SIGNATURE_URL: 'cert_signature_url',
  STAMP_URL: 'cert_stamp_url',
  COMPETENT_PERSON_NAME: 'cert_competent_person_name',
  DESIGNATION: 'cert_designation',
  UPDATED_AT: 'cert_config_updated_at',
  VERSION: 'cert_config_version',
};

@Injectable()
export class SettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly localStorageService: LocalStorageService,
  ) {}

  async findAll() {
    const settings = await this.prisma.systemSetting.findMany({
      where: {
        NOT: {
          key: { startsWith: 'user_perms_' },
        },
      },
    });
    const settingsMap = settings.reduce(
      (acc: any, s: any) => ({ ...acc, [s.key]: s.value }),
      {}
    );

    const result = settings.reduce(
      (acc: any, s: any) => {
        let val = s.value;
        if (s.key === 'whatsapp_zavu_api_key') {
          // Handled separately below to ensure environment variable status is resolved
          return acc;
        }
        if (SECRET_KEYS.includes(s.key) && val) {
          val = '••••••••••••';
        }
        return { ...acc, [s.key]: val };
      },
      {},
    );

    const env = settingsMap['whatsapp_zavu_environment'] || 'sandbox';
    const hasKey = env === 'live' 
      ? !!process.env.ZAVU_LIVE_API_KEY 
      : !!process.env.ZAVU_SANDBOX_API_KEY;
    result['whatsapp_zavu_api_key'] = hasKey
      ? 'Managed securely by server environment'
      : 'Not configured (missing server environment variable)';

    return result;
  }

  async getCertificateConfiguration() {
    const keys = Object.values(CERT_CONFIG_KEYS);
    const rows = await this.prisma.systemSetting.findMany({
      where: { key: { in: keys } },
    });
    const map = rows.reduce(
      (acc, r) => ({ ...acc, [r.key]: r.value }),
      {} as Record<string, string>,
    );

    const signature_url = map[CERT_CONFIG_KEYS.SIGNATURE_URL] || null;
    const stamp_url = map[CERT_CONFIG_KEYS.STAMP_URL] || null;
    const competent_person_name = map[CERT_CONFIG_KEYS.COMPETENT_PERSON_NAME] || '';
    const designation = map[CERT_CONFIG_KEYS.DESIGNATION] || 'Competent Person';
    const updated_at = map[CERT_CONFIG_KEYS.UPDATED_AT] || null;
    const config_version = map[CERT_CONFIG_KEYS.VERSION] || null;

    const warnings: string[] = [];
    if (!signature_url) warnings.push('Competent Person signature has not been uploaded.');
    if (!stamp_url) warnings.push('Company official stamp has not been uploaded.');

    return {
      signature_url,
      stamp_url,
      competent_person_name,
      designation,
      updated_at,
      config_version,
      has_signature: Boolean(signature_url),
      has_stamp: Boolean(stamp_url),
      warnings,
    };
  }

  async uploadCertificateAsset(
    file: { buffer: Buffer; originalname: string; mimetype: string } | undefined,
    assetType: string,
  ) {
    if (assetType !== 'signature' && assetType !== 'stamp') {
      throw new BadRequestException('assetType must be either "signature" or "stamp".');
    }
    if (!file || !file.buffer) {
      throw new BadRequestException('Image file is required.');
    }

    const url = await this.localStorageService.saveCertificateAsset(
      file.buffer,
      file.originalname || `${assetType}.png`,
      file.mimetype,
    );

    return {
      assetType,
      url,
      uploadedAt: new Date().toISOString(),
    };
  }

  async saveCertificateConfiguration(
    dto: {
      signature_url?: string | null;
      stamp_url?: string | null;
      competent_person_name?: string;
      designation?: string;
    },
    userId?: string,
  ) {
    const current = await this.getCertificateConfiguration();

    const nextSignatureUrl =
      dto.signature_url !== undefined ? (dto.signature_url || '') : (current.signature_url || '');
    const nextStampUrl =
      dto.stamp_url !== undefined ? (dto.stamp_url || '') : (current.stamp_url || '');
    const nextName =
      dto.competent_person_name !== undefined
        ? dto.competent_person_name.trim()
        : current.competent_person_name;
    const nextDesignation =
      dto.designation !== undefined && dto.designation.trim()
        ? dto.designation.trim()
        : (current.designation || 'Competent Person');

    const nowIso = new Date().toISOString();
    const nextVersion = `v-${Date.now()}-${uuidv4().substring(0, 8)}`;

    const entries: Array<[string, string]> = [
      [CERT_CONFIG_KEYS.SIGNATURE_URL, nextSignatureUrl],
      [CERT_CONFIG_KEYS.STAMP_URL, nextStampUrl],
      [CERT_CONFIG_KEYS.COMPETENT_PERSON_NAME, nextName],
      [CERT_CONFIG_KEYS.DESIGNATION, nextDesignation],
      [CERT_CONFIG_KEYS.UPDATED_AT, nowIso],
      [CERT_CONFIG_KEYS.VERSION, nextVersion],
    ];

    for (const [key, value] of entries) {
      await this.update(key, value, 'CERTIFICATE_CONFIG');
    }

    await this.prisma.auditLog.create({
      data: {
        user_id: userId || 'SYSTEM',
        action: 'UPDATE_CERTIFICATE_CONFIG',
        entity_type: 'SYSTEM_SETTING',
        entity_id: 'CERTIFICATE_CONFIG',
        old_data: JSON.stringify({
          cert_signature_url: current.signature_url || '',
          cert_stamp_url: current.stamp_url || '',
          cert_competent_person_name: current.competent_person_name || '',
          cert_designation: current.designation || '',
          cert_config_version: current.config_version || '',
        }),
        new_data: JSON.stringify({
          cert_signature_url: nextSignatureUrl,
          cert_stamp_url: nextStampUrl,
          cert_competent_person_name: nextName,
          cert_designation: nextDesignation,
          cert_config_version: nextVersion,
        }),
      },
    }).catch(() => {});

    return this.getCertificateConfiguration();
  }

  async update(key: string, value: string, category: string = 'GENERAL') {
    if (key === 'whatsapp_zavu_api_key') {
      const existing = await this.prisma.systemSetting.findUnique({ where: { key } });
      return existing || { id: 'whatsapp_zavu_api_key_mock', key, value: '', category };
    }

    let finalValue = value;

    if (SECRET_KEYS.includes(key)) {
      // If the incoming value is masked, keep the existing encrypted value
      if (value === '••••••••••••' || (value && value.startsWith('•••')) || !value) {
        const existing = await this.prisma.systemSetting.findUnique({ where: { key } });
        if (existing) return existing;
      }
      // Encrypt new plain key value
      finalValue = encrypt(value);
    }

    return this.prisma.systemSetting.upsert({
      where: { key },
      update: { value: finalValue, category },
      create: { key, value: finalValue, category },
    });
  }

  async getAuditLogs() {
    return this.prisma.auditLog.findMany({
      where: {
        entity_type: 'SYSTEM_SETTING',
      },
      orderBy: {
        created_at: 'desc',
      },
      take: 50,
    });
  }

  async updateBatch(settings: Record<string, string>, userId?: string) {
    // 1. Fetch current settings list for comparison
    const keysToCompare = Object.keys(settings);
    const existingSettings = await this.prisma.systemSetting.findMany({
      where: { key: { in: keysToCompare } },
    });
    const existingMap = existingSettings.reduce(
      (acc, s) => ({ ...acc, [s.key]: s.value }),
      {} as Record<string, string>,
    );

    // 2. Perform updates
    const promises = Object.entries(settings).map(([key, value]) =>
      this.update(key, value),
    );
    const results = await Promise.all(promises);

    // 3. Compare and record audit trail changes
    const changes: Record<string, { old: string; new: string }> = {};
    for (const [key, newValue] of Object.entries(settings)) {
      const oldValueRaw = existingMap[key] || '';

      // Determine what final value is saved (handling secrets masking and encryption)
      let finalNewValue = newValue;
      let finalOldValue = oldValueRaw;
      if (SECRET_KEYS.includes(key)) {
        if (newValue === '••••••••••••' || !newValue) {
          continue; // Key not modified
        }
        finalNewValue = '••••••••••••';
        finalOldValue = oldValueRaw ? '••••••••••••' : '';
      }

      if (finalOldValue !== finalNewValue) {
        changes[key] = {
          old: finalOldValue,
          new: finalNewValue,
        };
      }
    }

    if (Object.keys(changes).length > 0) {
      await this.prisma.auditLog.create({
        data: {
          user_id: userId || 'SYSTEM',
          action: 'UPDATE_SYSTEM_SETTINGS',
          entity_type: 'SYSTEM_SETTING',
          entity_id: 'SYSTEM',
          old_data: JSON.stringify(existingMap),
          new_data: JSON.stringify(settings),
        },
      });
    }

    return results;
  }
}
