import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { open, stat } from 'node:fs/promises';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

/**
 * Encrypted backup container:
 *   "CBK1" (4) | salt (16) | iv (12) | AES-256-GCM ciphertext (…) | auth tag (16)
 * The key is derived from BACKUP_ENCRYPTION_KEY with scrypt and a per-file random salt.
 */
const MAGIC = Buffer.from('CBK1');
const SALT_LEN = 16;
const IV_LEN = 12;
const TAG_LEN = 16;
const HEADER_LEN = MAGIC.length + SALT_LEN + IV_LEN;

const deriveKey = (secret: string, salt: Buffer) => scryptSync(secret, salt, 32, { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });

export async function encryptStreamToFile(source: Readable, target: string, secret: string): Promise<void> {
  const salt = randomBytes(SALT_LEN);
  const iv = randomBytes(IV_LEN);
  const cipher = createCipheriv('aes-256-gcm', deriveKey(secret, salt), iv);
  const out = createWriteStream(target, { mode: 0o600 });
  out.write(Buffer.concat([MAGIC, salt, iv]));
  await pipeline(source, cipher, out, { end: false });
  await new Promise<void>((resolve, reject) => out.end(cipher.getAuthTag(), (err?: Error | null) => (err ? reject(err) : resolve())));
}

export async function decryptFileToFile(source: string, target: string, secret: string): Promise<void> {
  const { size } = await stat(source);
  if (size < HEADER_LEN + TAG_LEN) throw new Error('Backup file is truncated');
  const fh = await open(source, 'r');
  const header = Buffer.alloc(HEADER_LEN);
  const tag = Buffer.alloc(TAG_LEN);
  try {
    await fh.read(header, 0, HEADER_LEN, 0);
    await fh.read(tag, 0, TAG_LEN, size - TAG_LEN);
  } finally {
    await fh.close();
  }
  if (!header.subarray(0, 4).equals(MAGIC)) throw new Error('Not an encrypted backup file');
  const salt = header.subarray(4, 4 + SALT_LEN);
  const iv = header.subarray(4 + SALT_LEN, HEADER_LEN);
  const decipher = createDecipheriv('aes-256-gcm', deriveKey(secret, salt), iv);
  decipher.setAuthTag(tag);
  const body = createReadStream(source, { start: HEADER_LEN, end: size - TAG_LEN - 1 });
  await pipeline(body, decipher as unknown as Transform, createWriteStream(target, { mode: 0o600 }));
}
