import { AppError } from '../../common/errors/app-error';

export type FileKind = 'image' | 'video';

interface Signature {
  mime: string;
  ext: string;
  kind: FileKind;
  test: (b: Buffer) => boolean;
}

const at = (b: Buffer, offset: number, bytes: number[]) => bytes.every((v, i) => b[offset + i] === v);
const ascii = (b: Buffer, offset: number, text: string) => b.subarray(offset, offset + text.length).toString('latin1') === text;

/** Magic-byte signatures — the declared Content-Type is never trusted on its own. */
const SIGNATURES: Signature[] = [
  { mime: 'image/jpeg', ext: 'jpg', kind: 'image', test: (b) => at(b, 0, [0xff, 0xd8, 0xff]) },
  { mime: 'image/png', ext: 'png', kind: 'image', test: (b) => at(b, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) },
  { mime: 'image/webp', ext: 'webp', kind: 'image', test: (b) => ascii(b, 0, 'RIFF') && ascii(b, 8, 'WEBP') },
  { mime: 'image/gif', ext: 'gif', kind: 'image', test: (b) => ascii(b, 0, 'GIF87a') || ascii(b, 0, 'GIF89a') },
  { mime: 'video/mp4', ext: 'mp4', kind: 'video', test: (b) => ascii(b, 4, 'ftyp') },
  { mime: 'video/webm', ext: 'webm', kind: 'video', test: (b) => at(b, 0, [0x1a, 0x45, 0xdf, 0xa3]) },
];

export interface DetectedFile {
  mime: string;
  ext: string;
  kind: FileKind;
}

export function detectFileType(buffer: Buffer): DetectedFile | undefined {
  const sig = SIGNATURES.find((s) => buffer.length >= 12 && s.test(buffer));
  return sig ? { mime: sig.mime, ext: sig.ext, kind: sig.kind } : undefined;
}

/**
 * Validates an upload by content signature, declared MIME header consistency and size limit.
 */
export function validateUpload(
  file: { buffer: Buffer; mimetype: string; size: number } | undefined,
  allowed: FileKind[],
  limits: { maxImageMb: number; maxVideoMb: number },
): DetectedFile {
  if (!file?.buffer?.length) throw AppError.badRequest('FILE_REQUIRED', 'A file is required');
  const detected = detectFileType(file.buffer);
  if (!detected || !allowed.includes(detected.kind)) {
    throw AppError.badRequest('FILE_TYPE_NOT_ALLOWED', `Allowed file types: ${allowed.join(', ')}`);
  }
  const declaredKind = file.mimetype.split('/')[0];
  if (declaredKind !== detected.kind) {
    throw AppError.badRequest('FILE_MIME_MISMATCH', 'Declared content type does not match file contents');
  }
  const maxMb = detected.kind === 'image' ? limits.maxImageMb : limits.maxVideoMb;
  if (file.size > maxMb * 1024 * 1024) {
    throw AppError.badRequest('FILE_TOO_LARGE', `Maximum size is ${maxMb} MB`, { maxMb });
  }
  return detected;
}
