import i18n from '../i18n';

let cinemaTz = 'Asia/Damascus';
export const setCinemaTimezone = (tz?: string) => {
  if (tz) cinemaTz = tz;
};
export const getCinemaTimezone = () => cinemaTz;

const locale = () => (i18n.language === 'ar' ? 'ar-SY' : 'en-GB');

export function money(amount: number | null | undefined, lang = i18n.language): string {
  const n = new Intl.NumberFormat(lang === 'ar' ? 'ar-SY' : 'en-US', { maximumFractionDigits: 0 }).format(amount ?? 0);
  return lang === 'ar' ? `${n} ل.س` : `${n} SYP`;
}

const fmt = (opts: Intl.DateTimeFormatOptions) => (d: string | Date | null | undefined) =>
  d ? new Intl.DateTimeFormat(locale(), { timeZone: cinemaTz, ...opts }).format(new Date(d)) : '—';

export const dateTime = fmt({ weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
export const fullDate = fmt({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
export const shortDate = fmt({ day: 'numeric', month: 'short', year: 'numeric' });
export const time = fmt({ hour: '2-digit', minute: '2-digit' });
export const weekday = fmt({ weekday: 'short' });
export const dayNum = fmt({ day: 'numeric' });
export const monthShort = fmt({ month: 'short' });

/** YYYY-MM-DD of a date in the cinema timezone. */
export function cinemaDay(d: string | Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: cinemaTz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(d));
}

export function nextDays(count: number): string[] {
  const out: string[] = [];
  const now = Date.now();
  for (let i = 0; i < count; i++) out.push(cinemaDay(new Date(now + i * 86_400_000)));
  return [...new Set(out)];
}

/** datetime-local input value ↔ ISO, interpreted in the browser's timezone. */
export function toLocalInput(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
export const fromLocalInput = (v: string) => (v ? new Date(v).toISOString() : undefined);

export const localized = (obj: object | null | undefined, base: string, lang = i18n.language): string => {
  if (!obj) return '';
  const rec = obj as Record<string, unknown>;
  const ar = rec[`${base}Ar`] as string | undefined;
  const en = (rec[`${base}En`] ?? rec[base]) as string | undefined;
  return (lang === 'ar' ? ar || en : en || ar) ?? '';
};

export const movieTitle = (m?: { title: string; titleAr?: string | null } | null, lang = i18n.language) =>
  !m ? '' : lang === 'ar' ? m.titleAr || m.title : m.title;
