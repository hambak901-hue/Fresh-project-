/**
 * @file resultFormat.ts
 * Shared format-detection helpers for official result documents (PDF and verified raster images).
 */

export const ADMIN_RESULT_ACCEPT =
  '.pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp';

const ALLOWED_RESULT_EXTS = ['pdf', 'jpg', 'jpeg', 'png', 'webp'];
const MAX_RESULT_BYTES = 15 * 1024 * 1024;

export function isImageDocument(mimeType?: string | null, fileName?: string | null): boolean {
  const mime = String(mimeType || '').toLowerCase().trim();
  if (mime.startsWith('image/')) {
    return true;
  }
  const lowerName = String(fileName || '').toLowerCase().trim();
  return /\.(jpe?g|png|webp)$/i.test(lowerName);
}

export function isPdfDocument(mimeType?: string | null, fileName?: string | null): boolean {
  const mime = String(mimeType || '').toLowerCase().trim();
  if (mime.includes('pdf')) {
    return true;
  }
  const lowerName = String(fileName || '').toLowerCase().trim();
  if (lowerName.endsWith('.pdf')) {
    return true;
  }
  return !isImageDocument(mimeType, fileName);
}

export function getResultExtension(mimeType?: string | null, fileName?: string | null): string {
  const mime = String(mimeType || '').toLowerCase().trim();
  if (mime === 'image/jpeg' || mime === 'image/jpg') return 'jpg';
  if (mime === 'image/png') return 'png';
  if (mime === 'image/webp') return 'webp';
  if (mime.includes('pdf')) return 'pdf';

  const match = String(fileName || '').toLowerCase().trim().match(/\.([a-z0-9]+)$/);
  if (match && ALLOWED_RESULT_EXTS.includes(match[1])) {
    return match[1] === 'jpeg' ? 'jpg' : match[1];
  }
  return 'pdf';
}

export function getResultTypeLabel(mimeType?: string | null, fileName?: string | null): 'Image' | 'PDF' {
  return isImageDocument(mimeType, fileName) ? 'Image' : 'PDF';
}

export function fallbackResultFilename(
  prefix: string,
  mimeType?: string | null,
  originalName?: string | null
): string {
  if (originalName && originalName.trim() !== '') {
    return originalName.trim();
  }
  const ext = getResultExtension(mimeType, originalName);
  return `${prefix}.${ext}`;
}

export function validateAdminResultFile(file: File | null): string | null {
  if (!file) {
    return 'Please attach an official result document (PDF or JPG/PNG/WEBP) to upload.';
  }
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  if (!ALLOWED_RESULT_EXTS.includes(ext)) {
    return 'Unsupported file format. Upload a valid PDF, JPG, PNG, or WEBP official result file.';
  }
  if (file.size <= 0 || file.size > MAX_RESULT_BYTES) {
    return 'Official result document must be between 1 byte and 15 MB.';
  }
  return null;
}
