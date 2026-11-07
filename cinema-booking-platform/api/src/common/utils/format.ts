export const CINEMA_TIMEZONE = process.env.CINEMA_TIMEZONE || 'Asia/Damascus';

export function formatMoney(amount: number, lang: 'ar' | 'en' = 'en'): string {
  const n = new Intl.NumberFormat(lang === 'ar' ? 'ar-SY' : 'en-US', { maximumFractionDigits: 0 }).format(amount);
  return lang === 'ar' ? `${n} ل.س` : `${n} SYP`;
}

export function formatDateTime(date: Date, lang: 'ar' | 'en' = 'en', timeZone = CINEMA_TIMEZONE): string {
  return new Intl.DateTimeFormat(lang === 'ar' ? 'ar-SY' : 'en-GB', {
    timeZone,
    weekday: 'short',
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

/** YYYY-MM-DD of a date in the cinema's timezone (used for "today" checks). */
export function cinemaDay(date: Date, timeZone = CINEMA_TIMEZONE): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

/** UTC instant for 00:00 of the given cinema-local day (YYYY-MM-DD). */
export function cinemaDayStart(day: string, timeZone = CINEMA_TIMEZONE): Date {
  const [y, m, d] = day.split('-').map(Number);
  const guess = new Date(Date.UTC(y, m - 1, d, 0, 0, 0));
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(guess);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asLocal = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'));
  const offset = asLocal - guess.getTime();
  return new Date(guess.getTime() - offset);
}
