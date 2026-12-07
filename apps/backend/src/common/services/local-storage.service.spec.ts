import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BadRequestException } from '@nestjs/common';

jest.mock('uuid', () => ({
  v4: () => crypto.randomUUID(),
}));

import { LocalStorageService } from './local-storage.service';

function buildValidMinimalJpeg(sofMarker = 0xc0): Buffer {
  // Minimal valid JPEG: SOI + DQT (67 bytes) + SOF0/SOF2 (1x1) + DHT + SOS + scan data + EOI
  const dqtPayload = Buffer.alloc(65, 0x10);
  dqtPayload[0] = 0x00;

  return Buffer.concat([
    Buffer.from([0xff, 0xd8]), // SOI
    Buffer.from([0xff, 0xdb, 0x00, 0x43]), // DQT length 67
    dqtPayload,
    Buffer.from([0xff, sofMarker, 0x00, 0x0b, 0x08, 0x00, 0x01, 0x00, 0x01, 0x01, 0x01, 0x11, 0x00]), // SOF (1x1)
    Buffer.from([0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00]), // SOS
    Buffer.from([0xd2, 0xcf, 0x20]), // scan data
    Buffer.from([0xff, 0xd9]), // EOI
  ]);
}

function buildValidMinimalPng(): Buffer {
  return Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64',
  );
}

describe('LocalStorageService image and file validation', () => {
  let tmpDir: string;
  let service: LocalStorageService;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gss-storage-test-'));
    process.env.PERSISTENT_UPLOAD_DIR = tmpDir;
    service = new LocalStorageService();
  });

  afterEach(() => {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors
    }
  });

  it('accepts valid baseline and progressive JPEG images', async () => {
    const baselineJpg = buildValidMinimalJpeg(0xc0);
    const progressiveJpg = buildValidMinimalJpeg(0xc2);

    const url1 = await service.saveFile(baselineJpg, 'equipment.jpg', 'image/jpeg');
    const url2 = await service.saveFile(progressiveJpg, 'equipment.JPEG', 'image/jpeg');

    expect(url1).toMatch(/\/public\/uploads\/.*\.jpg$/);
    expect(url2).toMatch(/\/public\/uploads\/.*\.jpeg$/);
  });

  it('accepts valid PNG, GIF, WebP, and PDF files', async () => {
    const png = buildValidMinimalPng();
    const gif = Buffer.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00]);
    const webp = Buffer.from('RIFF\x10\x00\x00\x00WEBPVP8 ', 'latin1');
    const pdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF', 'latin1');

    await expect(service.saveFile(png, 'photo.png', 'image/png')).resolves.toMatch(/\.png$/);
    await expect(service.saveFile(gif, 'anim.gif', 'image/gif')).resolves.toMatch(/\.gif$/);
    await expect(service.saveFile(webp, 'photo.webp', 'image/webp')).resolves.toMatch(/\.webp$/);
    await expect(service.saveFile(pdf, 'doc.pdf', 'application/pdf')).resolves.toMatch(/\.pdf$/);
  });

  it('rejects a truncated/corrupted JPEG even when starting with FF D8 FF', () => {
    // Corrupted 53-byte JPEG with truncated DQT segment length (00 43 = 67 bytes)
    const corruptedJpg = Buffer.from(
      'ffd8ffe000104a46494600010101004800480000ffdb004300ffc0000b080001000101011100ffda0008010100003f00d2cf20ffd9',
      'hex',
    );

    expect(() => service.validateFile(corruptedJpg, 'broken.jpg', 'image/jpeg')).toThrow(
      BadRequestException,
    );
  });

  it('rejects empty files, spoofed PNG-as-JPG, corrupted PNG, and corrupted WebP', () => {
    const emptyBuf = Buffer.alloc(0);
    const validPng = buildValidMinimalPng();
    const truncatedPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const fakeWebp = Buffer.from('RIFF\x00\x00\x00\x00WAVEfmt ', 'latin1');

    expect(() => service.validateFile(emptyBuf, 'empty.jpg', 'image/jpeg')).toThrow(BadRequestException);
    expect(() => service.validateFile(validPng, 'spoofed.jpg', 'image/jpeg')).toThrow(BadRequestException);
    expect(() => service.validateFile(truncatedPng, 'broken.png', 'image/png')).toThrow(BadRequestException);
    expect(() => service.validateFile(fakeWebp, 'fake.webp', 'image/webp')).toThrow(BadRequestException);
  });

  it('rejects files with no extension and unrecognized MIME type', () => {
    const buf = Buffer.from('random bytes');
    expect(() => service.validateFile(buf, 'noextension', 'application/octet-stream')).toThrow(
      BadRequestException,
    );
  });
});
