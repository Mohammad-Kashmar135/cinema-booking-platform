import { cinemaDay, cinemaDayStart, formatMoney } from './format';
import { humanCode, randomNumericCode, randomToken } from './crypto';
import { normalizeEmail, normalizePhone } from './normalize';
import { emailLayout, renderTemplate } from '../../modules/notifications/template-renderer';
import { parseQrPayload, qrPayload } from '../../modules/tickets/tickets.service';
import { validateSettingsGroup } from '../../modules/settings/settings.validation';
import { DEFAULT_SETTINGS } from '../../modules/settings/settings.defaults';
import { detectFileType, validateUpload } from '../../infrastructure/storage/file-validation';

describe('normalisation', () => {
  it('normalises Syrian phone numbers including Arabic-Indic digits', () => {
    expect(normalizePhone('0944 123 456')).toBe('+963944123456');
    expect(normalizePhone('00963944123456')).toBe('+963944123456');
    expect(normalizePhone('٠٩٤٤١٢٣٤٥٦')).toBe('+963944123456');
    expect(normalizeEmail('  Lina@Example.COM ')).toBe('lina@example.com');
  });
});

describe('random identifiers', () => {
  it('produces CSPRNG tokens, OTPs and human codes with the expected shape', () => {
    expect(randomToken(24)).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(randomNumericCode(6)).toMatch(/^\d{6}$/);
    expect(humanCode('CB', 8)).toMatch(/^CB-[A-HJ-NP-Z2-9]{8}$/);
    expect(new Set(Array.from({ length: 200 }, () => randomToken(24))).size).toBe(200);
  });
});

describe('QR payloads', () => {
  it('round-trips the versioned payload and rejects garbage', () => {
    const t = randomToken(24);
    expect(parseQrPayload(qrPayload(t))).toBe(t);
    expect(parseQrPayload('<script>')).toBeNull();
    expect(parseQrPayload('CBT1:short')).toBeNull();
  });
});

describe('templates', () => {
  it('substitutes variables and HTML-escapes them for email', () => {
    expect(renderTemplate('Hi {{name}} — {{missing}}!', { name: 'Lina' })).toBe('Hi Lina — !');
    expect(renderTemplate('{{x}}', { x: '<b>"&' }, true)).toBe('&lt;b&gt;&quot;&amp;');
    expect(emailLayout({ lang: 'ar', title: 't', bodyHtml: 'b', cinema: 'c' })).toContain('dir="rtl"');
  });
});

describe('formatting & cinema timezone', () => {
  it('formats SYP amounts in both languages', () => {
    expect(formatMoney(102000, 'en')).toBe('102,000 SYP');
    expect(formatMoney(102000, 'ar')).toContain('ل.س');
  });
  it('computes cinema-local day boundaries (Asia/Damascus, UTC+3)', () => {
    const start = cinemaDayStart('2026-11-20', 'Asia/Damascus');
    expect(start.toISOString()).toBe('2026-11-19T21:00:00.000Z');
    expect(cinemaDay(new Date('2026-11-19T21:30:00Z'), 'Asia/Damascus')).toBe('2026-11-20');
  });
});

describe('settings validation', () => {
  it('accepts defaults and rejects invalid values', () => {
    for (const [group, value] of Object.entries(DEFAULT_SETTINGS)) {
      expect(() => validateSettingsGroup(group as keyof typeof DEFAULT_SETTINGS, value)).not.toThrow();
    }
    expect(() => validateSettingsGroup('booking', { ...DEFAULT_SETTINGS.booking, holdMinutes: 0 })).toThrow();
    expect(() => validateSettingsGroup('fees', { ...DEFAULT_SETTINGS.fees, tax: { enabled: true, type: 'PERCENTAGE', value: 101 } })).toThrow();
    expect(() => validateSettingsGroup('whatsapp', { ...DEFAULT_SETTINGS.whatsapp, number: 'abc' })).toThrow();
  });
});

describe('upload validation', () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0]);
  const limits = { maxImageMb: 1, maxVideoMb: 2 };
  it('detects real file types from magic bytes', () => {
    expect(detectFileType(png)?.mime).toBe('image/png');
    expect(detectFileType(Buffer.from('<?php echo 1; ?>....'))).toBeUndefined();
  });
  it('rejects spoofed MIME headers, disallowed kinds and oversize files', () => {
    expect(validateUpload({ buffer: png, mimetype: 'image/png', size: png.length }, ['image'], limits).ext).toBe('png');
    expect(() => validateUpload({ buffer: png, mimetype: 'video/mp4', size: png.length }, ['image'], limits)).toThrow(/does not match/);
    expect(() => validateUpload({ buffer: Buffer.from('GIF89a-not-really-a-video'), mimetype: 'image/gif', size: 10 }, ['video'], limits)).toThrow(/Allowed/);
    expect(() => validateUpload({ buffer: png, mimetype: 'image/png', size: 2 * 1024 * 1024 }, ['image'], limits)).toThrow(/Maximum/);
  });
});
