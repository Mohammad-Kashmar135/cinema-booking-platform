/** Lower-cases and trims email addresses so uniqueness checks are case-insensitive. */
export const normalizeEmail = (email?: string | null): string | null =>
  email ? email.trim().toLowerCase() : null;

/**
 * Normalises phone numbers to a canonical digits-only form with a leading '+'.
 * Arabic-Indic digits are converted to ASCII. Syrian local numbers (09XXXXXXXX)
 * are expanded to +9639XXXXXXXX.
 */
export function normalizePhone(phone?: string | null): string | null {
  if (!phone) return null;
  const ascii = phone
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
  let digits = ascii.replace(/[^\d+]/g, '');
  if (digits.startsWith('00')) digits = '+' + digits.slice(2);
  if (/^09\d{8}$/.test(digits)) digits = '+963' + digits.slice(1);
  if (!digits.startsWith('+')) digits = '+' + digits;
  return digits;
}

export const isEmail = (value: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
