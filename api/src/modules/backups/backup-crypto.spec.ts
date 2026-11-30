import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { decryptFileToFile, encryptStreamToFile } from './backup-crypto';

describe('encrypted backup container', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bk-'));
  const secret = 'a-very-long-backup-passphrase-for-tests-1234';
  const payload = randomBytes(256 * 1024 + 17);

  it('round-trips data through AES-256-GCM', async () => {
    await encryptStreamToFile(Readable.from([payload]), join(dir, 'b.enc'), secret);
    const enc = readFileSync(join(dir, 'b.enc'));
    expect(enc.subarray(0, 4).toString()).toBe('CBK1');
    expect(enc.includes(payload.subarray(0, 64))).toBe(false);
    await decryptFileToFile(join(dir, 'b.enc'), join(dir, 'b.out'), secret);
    expect(readFileSync(join(dir, 'b.out')).equals(payload)).toBe(true);
  });

  it('detects tampering and wrong keys', async () => {
    const enc = readFileSync(join(dir, 'b.enc'));
    enc[100] ^= 0xff;
    writeFileSync(join(dir, 'bad.enc'), enc);
    await expect(decryptFileToFile(join(dir, 'bad.enc'), join(dir, 'bad.out'), secret)).rejects.toThrow();
    await expect(decryptFileToFile(join(dir, 'b.enc'), join(dir, 'w.out'), 'another-passphrase-that-is-long-enough')).rejects.toThrow();
  });
});
