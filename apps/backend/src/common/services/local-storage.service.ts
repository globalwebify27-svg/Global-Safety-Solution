import { Injectable, InternalServerErrorException, BadRequestException } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { v4 as uuidv4 } from 'uuid';
import { getPersistentUploadsDir } from '../utils/storage-utils';

// ----- File Validation Constants -----
const MAX_FILE_SIZE_BYTES = 25 * 1024 * 1024; // 25 MB

const ALLOWED_EXTENSIONS = new Set([
    '.jpg', '.jpeg', '.png', '.gif', '.webp',           // Images
    '.pdf', '.doc', '.docx', '.xls', '.xlsx',            // Documents
    '.csv', '.txt', '.ppt', '.pptx',                     // Other docs
]);

const BLOCKED_EXTENSIONS = new Set([
    '.exe', '.sh', '.bat', '.cmd', '.ps1', '.msi', '.com', // Executables
    '.js', '.php', '.py', '.rb', '.pl', '.cgi',            // Server scripts
    '.jar', '.war', '.dll', '.so', '.bin',                  // Binaries
]);

// Magic byte signatures for MIME validation
const MIME_SIGNATURES: Array<{ ext: string[]; bytes: number[]; offset?: number }> = [
    { ext: ['.jpg', '.jpeg'], bytes: [0xFF, 0xD8, 0xFF] },
    { ext: ['.png'], bytes: [0x89, 0x50, 0x4E, 0x47] },
    { ext: ['.gif'], bytes: [0x47, 0x49, 0x46, 0x38] },
    { ext: ['.pdf'], bytes: [0x25, 0x50, 0x44, 0x46] },       // %PDF
    { ext: ['.webp'], bytes: [0x52, 0x49, 0x46, 0x46], offset: 0 }, // RIFF
    { ext: ['.doc', '.xls', '.ppt'], bytes: [0xD0, 0xCF, 0x11, 0xE0] }, // OLE2
    { ext: ['.docx', '.xlsx', '.pptx'], bytes: [0x50, 0x4B, 0x03, 0x04] }, // ZIP/OOXML
];

@Injectable()
export class LocalStorageService {
    private readonly targetDirs: string[];

    constructor() {
        // Target the single centralized persistent uploads path
        const uploadDir = getPersistentUploadsDir();
        this.targetDirs = [uploadDir];

        this.targetDirs.forEach((dir) => {
            try {
                if (!fs.existsSync(dir)) {
                    fs.mkdirSync(dir, { recursive: true });
                }
            } catch (e) {
                // Ignore permissions warnings during initialization
            }
        });
    }

    // =====================================================================
    // FILE VALIDATION
    // =====================================================================

    /**
     * Validates file before saving: checks size, extension, blocked types,
     * filename sanitization, and MIME magic bytes.
     * Throws BadRequestException with meaningful error messages on failure.
     */
    validateFile(fileBuffer: Buffer, originalName: string, fileMimeType?: string): void {
        // 1. File size check
        if (fileBuffer.length > MAX_FILE_SIZE_BYTES) {
            const sizeMB = (fileBuffer.length / (1024 * 1024)).toFixed(1);
            throw new BadRequestException(
                `File size (${sizeMB} MB) exceeds maximum allowed limit of 25 MB.`,
            );
        }

        // 2. Sanitize and validate filename
        const sanitizedName = this.sanitizeFilename(originalName);
        let ext = path.extname(sanitizedName).toLowerCase();

        // If extension is missing, infer from fileMimeType if available
        if (!ext && fileMimeType) {
            if (fileMimeType.includes('pdf')) ext = '.pdf';
            else if (fileMimeType.includes('jpeg') || fileMimeType.includes('jpg')) ext = '.jpg';
            else if (fileMimeType.includes('png')) ext = '.png';
            else if (fileMimeType.includes('webp')) ext = '.webp';
        }

        // 3. Block dangerous executable extensions
        if (BLOCKED_EXTENSIONS.has(ext)) {
            throw new BadRequestException(
                `File type "${ext}" is not allowed for security reasons.`,
            );
        }

        // 4. Check allowed extensions
        if (ext && !ALLOWED_EXTENSIONS.has(ext)) {
            throw new BadRequestException(
                `File type "${ext}" is not supported. Allowed: ${[...ALLOWED_EXTENSIONS].join(', ')}`,
            );
        }

        // 5. MIME magic byte validation (cross-check extension vs actual file content)
        if (ext && fileBuffer.length >= 4) {
            this.validateMimeBytes(fileBuffer, ext);
        }
    }

    /**
     * Sanitizes a filename: strips directory traversal, path separators,
     * null bytes, and control characters.
     */
    private sanitizeFilename(name: string): string {
        if (!name) return 'file.pdf';
        return name
            .replace(/\.\./g, '')           // Remove directory traversal
            .replace(/[\/\\]/g, '')          // Remove path separators
            .replace(/\0/g, '')              // Remove null bytes
            .replace(/[\x00-\x1f\x7f]/g, '') // Remove control characters
            .trim() || 'file.pdf';
    }

    /**
     * Validates file content magic bytes against the declared extension.
     */
    private validateMimeBytes(buffer: Buffer, ext: string): void {
        // Standard ISO 32000-1 allows %PDF to appear anywhere within the first 1024-2048 bytes
        // (to account for UTF-8 BOM \xEF\xBB\xBF, leading newlines/comments, and scan wrappers)
        if (ext === '.pdf') {
            const headerLimit = Math.min(buffer.length, 2048);
            const header = buffer.subarray(0, headerLimit).toString('latin1');
            if (!header.includes('%PDF')) {
                throw new BadRequestException(
                    `File content does not match the declared file type "${ext}". The file may be corrupted or misnamed.`,
                );
            }
            return;
        }

        const sig = MIME_SIGNATURES.find((s) => s.ext.includes(ext));
        if (!sig) return;

        const offset = sig.offset || 0;
        const matches = sig.bytes.every(
            (byte, i) => buffer.length > offset + i && buffer[offset + i] === byte,
        );

        if (!matches) {
            const strictExts = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp']);
            if (strictExts.has(ext)) {
                throw new BadRequestException(
                    `File content does not match the declared file type "${ext}". The file may be corrupted or misnamed.`,
                );
            }
        }
    }

    /**
     * Validates certificate asset image files (PNG, JPG, JPEG, WebP) up to 5 MB.
     */
    validateCertificateAssetImage(
        fileBuffer: Buffer,
        originalName: string,
        fileMimeType?: string,
        maxSizeBytes: number = 5 * 1024 * 1024,
    ): string {
        if (!fileBuffer || fileBuffer.length === 0) {
            throw new BadRequestException('Uploaded image file is empty.');
        }

        if (fileBuffer.length > maxSizeBytes) {
            const sizeMB = (fileBuffer.length / (1024 * 1024)).toFixed(2);
            throw new BadRequestException(
                `Image size (${sizeMB} MB) exceeds maximum allowed limit of ${(maxSizeBytes / (1024 * 1024)).toFixed(0)} MB.`,
            );
        }

        const sanitizedName = this.sanitizeFilename(originalName);
        let ext = path.extname(sanitizedName).toLowerCase();

        if (!ext && fileMimeType) {
            if (fileMimeType.includes('png')) ext = '.png';
            else if (fileMimeType.includes('jpeg') || fileMimeType.includes('jpg')) ext = '.jpg';
            else if (fileMimeType.includes('webp')) ext = '.webp';
        }

        const allowedImageExts = new Set(['.png', '.jpg', '.jpeg', '.webp']);
        if (!ext || !allowedImageExts.has(ext)) {
            throw new BadRequestException(
                `Unsupported image format "${ext || 'unknown'}". Allowed formats: PNG, JPG, JPEG, WebP.`,
            );
        }

        this.validateMimeBytes(fileBuffer, ext);
        if (ext === '.webp' && fileBuffer.length >= 12) {
            const webpMarker = fileBuffer.subarray(8, 12).toString('ascii');
            if (webpMarker !== 'WEBP') {
                throw new BadRequestException('File content does not match WebP image format.');
            }
        }

        return ext;
    }

    /**
     * Saves an immutable certificate signature or stamp image into persistent_uploads/cert-assets/.
     * Returns a portable relative path `/public/uploads/cert-assets/<uuid><ext>` and never overwrites older assets.
     */
    async saveCertificateAsset(
        fileBuffer: Buffer,
        originalName: string,
        fileMimeType?: string,
    ): Promise<string> {
        const ext = this.validateCertificateAssetImage(fileBuffer, originalName, fileMimeType);
        const uniqueFileName = `${uuidv4()}${ext}`;
        let wroteAny = false;

        for (const baseDir of this.targetDirs) {
            try {
                const certAssetsDir = path.join(baseDir, 'cert-assets');
                if (!fs.existsSync(certAssetsDir)) {
                    fs.mkdirSync(certAssetsDir, { recursive: true });
                }
                await fs.promises.writeFile(path.join(certAssetsDir, uniqueFileName), fileBuffer);
                wroteAny = true;
            } catch (err: any) {
                console.warn(`Certificate asset write notice for ${baseDir}:`, err?.message || err);
            }
        }

        if (!wroteAny) {
            throw new InternalServerErrorException('Failed to persist certificate asset image.');
        }

        return `/public/uploads/cert-assets/${uniqueFileName}`;
    }

    /**
     * Reads a stored asset buffer from persistent_uploads given a relative or full `/public/uploads/...` URL.
     */
    readStoredAssetBuffer(assetUrl: string | null | undefined): Buffer | null {
        if (!assetUrl || assetUrl === '#') return null;

        try {
            let urlPath = assetUrl.trim();
            if (urlPath.startsWith('http://') || urlPath.startsWith('https://')) {
                urlPath = new URL(urlPath).pathname;
            }

            const marker = '/public/uploads/';
            const idx = urlPath.indexOf(marker);
            if (idx === -1) return null;

            const relativeSubPath = urlPath.substring(idx + marker.length).replace(/^\/+/, '');
            if (!relativeSubPath || relativeSubPath.includes('..') || relativeSubPath.includes('\0')) {
                return null;
            }

            const safeParts = relativeSubPath.split('/').filter(Boolean);
            for (const baseDir of this.targetDirs) {
                const candidate = path.resolve(baseDir, ...safeParts);
                const resolvedBase = path.resolve(baseDir);
                if (!candidate.startsWith(resolvedBase + path.sep)) {
                    continue;
                }
                if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
                    return fs.readFileSync(candidate);
                }
            }
        } catch (err: any) {
            console.warn('[LocalStorageService] Failed reading stored asset:', err?.message || err);
        }

        return null;
    }

    // =====================================================================
    // FILE SAVE
    // =====================================================================

    /**
     * Validates, saves file across all target directories simultaneously,
     * and returns the public access URL.
     */
    async saveFile(fileBuffer: Buffer, originalName: string, fileMimeType?: string): Promise<string> {
        try {
            // Validate before writing
            this.validateFile(fileBuffer, originalName, fileMimeType);

            const sanitizedName = this.sanitizeFilename(originalName);
            const fileExtension = path.extname(sanitizedName).toLowerCase() || '.pdf';
            const uniqueFileName = `${uuidv4()}${fileExtension}`;

            let wroteAny = false;
            for (const dir of this.targetDirs) {
                try {
                    if (!fs.existsSync(dir)) {
                        fs.mkdirSync(dir, { recursive: true });
                    }
                    await fs.promises.writeFile(path.join(dir, uniqueFileName), fileBuffer);
                    wroteAny = true;
                } catch (err: any) {
                    console.warn(`Storage write attempt notice for ${dir}:`, err?.message || err);
                }
            }

            if (!wroteAny) {
                throw new InternalServerErrorException(
                    'File upload failed: unable to write file to storage.',
                );
            }

            // Determine domain URL dynamically:
            const envBackendUrl = (process.env.BACKEND_URL || 'http://localhost:3001').replace(/\/$/, '');
            const cleanDomain = envBackendUrl.replace(/\/api$/, '');
            return `${cleanDomain}/public/uploads/${uniqueFileName}`;
        } catch (error) {
            if (error instanceof BadRequestException) {
                throw error;
            }
            console.error('Failed to save file to disk:', error);
            throw new InternalServerErrorException('File upload failed');
        }
    }

    // =====================================================================
    // RAW FILE SAVE (used by remote sync endpoint)
    // =====================================================================

    /**
     * Saves a raw file buffer directly to all permanent storage directories.
     */
    async saveRawFile(fileBuffer: Buffer, fileName: string): Promise<void> {
        const sanitized = this.sanitizeFilename(fileName);
        for (const dir of this.targetDirs) {
            try {
                if (!fs.existsSync(dir)) {
                    fs.mkdirSync(dir, { recursive: true });
                }
                await fs.promises.writeFile(path.join(dir, sanitized), fileBuffer);
            } catch (e) {
                // Ignore non-existent path write errors
            }
        }
    }

    // =====================================================================
    // FILE DELETE (physical cleanup from all target directories)
    // =====================================================================

    /**
     * Extracts the filename from a full URL and deletes the physical file
     * from all target directories.
     */
    async deleteFile(fileUrl: string): Promise<boolean> {
        if (!fileUrl) return false;

        try {
            const fileName = this.extractFilenameFromUrl(fileUrl);
            if (!fileName) {
                console.warn('Could not extract filename from URL for deletion:', fileUrl);
                return false;
            }

            if (fileName.includes('..') || fileName.includes('/') || fileName.includes('\\')) {
                console.warn('Suspicious filename rejected for deletion:', fileName);
                return false;
            }

            let deleted = false;
            for (const dir of this.targetDirs) {
                try {
                    const targetPath = path.join(dir, fileName);
                    if (fs.existsSync(targetPath)) {
                        await fs.promises.unlink(targetPath);
                        deleted = true;
                    }
                } catch (err) {
                    // Ignore missing file errors
                }
            }

            if (deleted) {
                console.log(`Physical file unlinked cleanly from storage paths: ${fileName}`);
            }
            return deleted;
        } catch (error) {
            console.warn('deleteFile unexpected error:', error);
            return false;
        }
    }

    /**
     * Extracts the filename from a URL path.
     * Handles: "https://domain.com/public/uploads/abc-123.jpg" → "abc-123.jpg"
     * Handles: "/public/uploads/abc-123.jpg" → "abc-123.jpg"
     */
    private extractFilenameFromUrl(fileUrl: string): string | null {
        if (!fileUrl || fileUrl === '#') return null;
        try {
            if (fileUrl.startsWith('data:')) return null;

            let urlPath = fileUrl;
            try {
                const parsed = new URL(fileUrl);
                urlPath = parsed.pathname;
            } catch {
                // Not a full URL, treat as a path
            }

            const parts = urlPath.split('/').filter(Boolean);
            const filename = parts[parts.length - 1];

            if (filename && filename.includes('.')) {
                return filename;
            }
            return null;
        } catch {
            return null;
        }
    }

    // =====================================================================
    // ROLLBACK HELPER
    // =====================================================================

    /**
     * Deletes a file that was just saved, used for transactional rollback
     * when database insertion fails after file was written to disk.
     */
    async rollbackSavedFile(fileUrl: string): Promise<void> {
        try {
            await this.deleteFile(fileUrl);
            console.log('Rollback: cleaned up orphan file after DB failure:', fileUrl);
        } catch (err) {
            console.warn('Rollback: failed to clean up orphan file:', fileUrl, err);
        }
    }

    // =====================================================================
    // REMOTE HOSTINGER SYNC
    // =====================================================================

    private async syncToRemoteHostinger(
        fileBuffer: Buffer,
        uniqueFileName: string,
        remoteHostingerUrl: string,
    ): Promise<void> {
        try {
            const targetUrl = `${remoteHostingerUrl.replace(/\/$/, '')}/api/documents/sync-raw-file`;
            const formData = new FormData();
            const blob = new Blob([new Uint8Array(fileBuffer)], { type: 'application/octet-stream' });
            formData.append('file', blob, uniqueFileName);

            const response = await fetch(targetUrl, {
                method: 'POST',
                headers: {
                    'x-sync-secret': 'gss_internal_sync_2026',
                },
                body: formData,
            });

            if (!response.ok) {
                console.warn('Sync to Hostinger returned status:', response.status, await response.text());
            } else {
                console.log('Successfully synced file to Hostinger persistent storage:', uniqueFileName);
            }
        } catch (e: any) {
            console.warn('Background sync to Hostinger server notice:', e?.message || e);
        }
    }
}