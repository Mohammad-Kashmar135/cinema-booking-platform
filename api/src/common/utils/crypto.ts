import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

export const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');

export const hmacSha256 = (secret: string, value: string): string => createHmac('sha256', secret).update(value).digest('hex');

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

/** Cryptographically random, URL-safe opaque token. */
export const randomToken = (bytes = 32): string => randomBytes(bytes).toString('base64url');

/** Uniformly random numeric code (e.g. OTP) using a CSPRNG. */
export const randomNumericCode = (digits = 6): string =>
  Array.from({ length: digits }, () => randomInt(0, 10).toString()).join('');

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
/** Human-friendly reference numbers (no ambiguous characters). */
export function humanCode(prefix: string, length = 8): string {
  const bytes = randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i++) out += ALPHABET[bytes[i] % ALPHABET.length];
  return `${prefix}-${out}`;
}
