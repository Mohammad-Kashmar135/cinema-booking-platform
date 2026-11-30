import { describe, expect, it } from 'vitest';
import { cinemaDay, localized, money, movieTitle, nextDays } from './format';

describe('money', () => {
  it('formats whole Syrian Pounds in English', () => {
    expect(money(25000, 'en')).toBe('25,000 SYP');
  });
  it('formats with the Arabic currency suffix', () => {
    expect(money(25000, 'ar').endsWith('ل.س')).toBe(true);
  });
  it('treats null as zero and drops fractions', () => {
    expect(money(null, 'en')).toBe('0 SYP');
    expect(money(1234.7, 'en')).toBe('1,235 SYP');
  });
});

describe('localized', () => {
  const genre = { nameEn: 'Drama', nameAr: 'دراما' };
  it('picks the active language and falls back to the other', () => {
    expect(localized(genre, 'name', 'ar')).toBe('دراما');
    expect(localized(genre, 'name', 'en')).toBe('Drama');
    expect(localized({ nameEn: 'Drama' }, 'name', 'ar')).toBe('Drama');
    expect(localized(null, 'name', 'en')).toBe('');
  });
  it('treats the bare field as the English value', () => {
    expect(localized({ title: 'Dune', titleAr: 'كثيب' }, 'title', 'en')).toBe('Dune');
  });
});

describe('movieTitle', () => {
  it('uses the Arabic title when available', () => {
    expect(movieTitle({ title: 'Dune', titleAr: 'كثيب' }, 'ar')).toBe('كثيب');
    expect(movieTitle({ title: 'Dune', titleAr: null }, 'ar')).toBe('Dune');
  });
});

describe('cinema calendar', () => {
  it('computes the day in the cinema timezone (Asia/Damascus, UTC+3)', () => {
    // 22:30 UTC is already the next day in Damascus.
    expect(cinemaDay('2026-11-06T22:30:00Z')).toBe('2026-11-07');
  });
  it('returns unique consecutive days', () => {
    const days = nextDays(7);
    expect(days.length).toBe(7);
    expect(new Set(days).size).toBe(7);
  });
});
