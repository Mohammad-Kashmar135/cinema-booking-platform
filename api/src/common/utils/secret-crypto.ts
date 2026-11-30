import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';

/**
 * AES-256-GCM encryption for short secret strings (SMTP passwords, SMS gateway tokens, …)
 * stored in the `settings` table. Each value gets its own random salt and IV; the key is
 * derived from SETTINGS_ENCRYPTION_KEY (falling back to BACKUP_ENCRYPTION_KEY) with scrypt.
 * Output: "enc:v1:" + base64(salt(16) | iv(12) | authTag(16) | ciphertext).
 */
const PREFIX = 'enc:v1:';
const SALT_LEN = 16;
const IV_LEN = 12;
const TAG_LEN = 16;

const deriveKey = (secret: string, salt: Buffer) => scryptSync(secret, salt, 32, { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });

export const isEncryptedSecret = (value: unknown): value is string => typeof value === 'string' && value.startsWith(PREFIX);

/** Encrypts a plaintext secret. Returns '' unchanged (nothing to protect). */
export function encryptSecret(plain: string, key: string): string {
  if (!plain) return '';
  const salt = randomBytes(SALT_LEN);
  const iv = randomBytes(IV_LEN);
  const cipher = createCipheriv('aes-256-gcm', deriveKey(key, salt), iv);
  const ciphertext = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return PREFIX + Buffer.concat([salt, iv, tag, ciphertext]).toString('base64');
}

/**
 * Decrypts a value produced by {@link encryptSecret}. Returns '' for an empty value, the value
 * itself unchanged if it isn't in encrypted form (legacy plaintext), and '' with no throw if the
 * key is wrong or the blob is corrupt (callers treat that the same as "not configured").
 */
export function decryptSecret(value: string, key: string): string {
  if (!value) return '';
  if (!isEncryptedSecret(value)) return value;
  try {
    const raw = Buffer.from(value.slice(PREFIX.length), 'base64');
    const salt = raw.subarray(0, SALT_LEN);
    const iv = raw.subarray(SALT_LEN, SALT_LEN + IV_LEN);
    const tag = raw.subarray(SALT_LEN + IV_LEN, SALT_LEN + IV_LEN + TAG_LEN);
    const ciphertext = raw.subarray(SALT_LEN + IV_LEN + TAG_LEN);
    const decipher = createDecipheriv('aes-256-gcm', deriveKey(key, salt), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}
