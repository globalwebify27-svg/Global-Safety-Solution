export const ALLOWED_IMAGE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'gif', 'webp'] as const;

export const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/pjpeg',
  'image/png',
  'image/gif',
  'image/webp',
]);

export const DEFAULT_MAX_IMAGE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB

export class ImageValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ImageValidationError';
  }
}

async function hasValidImageSignature(file: File, ext: string): Promise<boolean> {
  const headerSlice = file.slice(0, 16);
  const bytes = new Uint8Array(await headerSlice.arrayBuffer());

  if (ext === 'jpg' || ext === 'jpeg') {
    return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }

  if (ext === 'png') {
    const pngSig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    return bytes.length >= 8 && pngSig.every((b, idx) => bytes[idx] === b);
  }

  if (ext === 'gif') {
    if (bytes.length < 6) return false;
    const sig = String.fromCharCode(...bytes.slice(0, 6));
    return sig === 'GIF87a' || sig === 'GIF89a';
  }

  if (ext === 'webp') {
    if (bytes.length < 12) return false;
    const riff = String.fromCharCode(...bytes.slice(0, 4));
    const webp = String.fromCharCode(...bytes.slice(8, 12));
    return riff === 'RIFF' && webp === 'WEBP';
  }

  return false;
}

function loadDecodedImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();

    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      if (img.naturalWidth <= 0 || img.naturalHeight <= 0) {
        reject(
          new ImageValidationError(
            `Image "${file.name}" has invalid dimensions and cannot be uploaded.`,
          ),
        );
        return;
      }
      resolve(img);
    };

    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(
        new ImageValidationError(
          `Image "${file.name}" is corrupted, unreadable, or unsupported and cannot be uploaded.`,
        ),
      );
    };

    img.src = objectUrl;
  });
}

function canvasToJpegBlob(
  img: HTMLImageElement,
  maxWidth: number,
  maxHeight: number,
  quality: number,
): Promise<Blob | null> {
  return new Promise((resolve) => {
    let width = img.naturalWidth || img.width;
    let height = img.naturalHeight || img.height;

    if (width > height) {
      if (width > maxWidth) {
        height = Math.max(1, Math.round((height * maxWidth) / width));
        width = maxWidth;
      }
    } else if (height > maxHeight) {
      width = Math.max(1, Math.round((width * maxHeight) / height));
      height = maxHeight;
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      resolve(null);
      return;
    }

    // Fill white background before drawing so transparent PNGs do not turn black in JPEG
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    canvas.toBlob((blob) => resolve(blob), 'image/jpeg', quality);
  });
}

/**
 * Validates an uploaded image file (size, extension, MIME type, magic bytes, and
 * full browser decode) and compresses valid images to JPEG for upload.
 * Throws ImageValidationError if the file is invalid or undecodable.
 */
export async function validateAndCompressImage(
  file: File,
  options?: { maxSizeBytes?: number; maxWidth?: number; maxHeight?: number; quality?: number },
): Promise<File> {
  const maxSizeBytes = options?.maxSizeBytes ?? DEFAULT_MAX_IMAGE_SIZE_BYTES;
  const maxWidth = options?.maxWidth ?? 1024;
  const maxHeight = options?.maxHeight ?? 1024;
  const quality = options?.quality ?? 0.7;

  if (!file || file.size <= 0) {
    throw new ImageValidationError(`File "${file?.name || 'unknown'}" is empty and cannot be uploaded.`);
  }

  if (file.size > maxSizeBytes) {
    const maxMb = (maxSizeBytes / (1024 * 1024)).toFixed(0);
    throw new ImageValidationError(`File "${file.name}" exceeds maximum allowed limit of ${maxMb}MB.`);
  }

  let ext = file.name.includes('.') ? file.name.split('.').pop()?.toLowerCase() || '' : '';
  const mimeLower = (file.type || '').toLowerCase();

  if (!ext && mimeLower) {
    if (mimeLower === 'image/jpeg' || mimeLower === 'image/jpg' || mimeLower === 'image/pjpeg') {
      ext = 'jpg';
    } else if (mimeLower === 'image/png') {
      ext = 'png';
    } else if (mimeLower === 'image/gif') {
      ext = 'gif';
    } else if (mimeLower === 'image/webp') {
      ext = 'webp';
    }
  }

  if (!ALLOWED_IMAGE_EXTENSIONS.includes(ext as (typeof ALLOWED_IMAGE_EXTENSIONS)[number])) {
    throw new ImageValidationError(
      `File "${file.name}" has an invalid format. Only image files (JPG, PNG, GIF, WEBP) are allowed.`,
    );
  }

  if (mimeLower && mimeLower !== 'application/octet-stream' && !ALLOWED_IMAGE_MIME_TYPES.has(mimeLower)) {
    throw new ImageValidationError(
      `File "${file.name}" has an unsupported MIME type (${file.type}). Only JPG, PNG, GIF, and WEBP images are allowed.`,
    );
  }

  const validSignature = await hasValidImageSignature(file, ext);
  if (!validSignature) {
    throw new ImageValidationError(
      `File "${file.name}" is not a valid ${ext.toUpperCase()} image or its header is corrupted.`,
    );
  }

  const decodedImg = await loadDecodedImage(file);

  // Image decoded cleanly; attempt compression, falling back to original only if canvas encoding fails
  try {
    const blob = await canvasToJpegBlob(decodedImg, maxWidth, maxHeight, quality);
    if (blob && blob.size > 0) {
      const baseName = file.name.includes('.') ? file.name.replace(/\.[^/.]+$/, '') : file.name;
      return new File([blob], `${baseName}.jpg`, { type: 'image/jpeg' });
    }
  } catch (err) {
    console.warn(`Canvas compression skipped for "${file.name}", using validated original file.`, err);
  }

  return file;
}
