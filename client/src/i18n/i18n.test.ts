import { describe, expect, it } from 'vitest';
import ar from './ar';
import en from './en';

type Tree = { [k: string]: string | Tree };

function leaves(tree: Tree, prefix = ''): Map<string, string> {
  const out = new Map<string, string>();
  for (const [k, v] of Object.entries(tree)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (typeof v === 'string') out.set(key, v);
    else for (const [ck, cv] of leaves(v, key)) out.set(ck, cv);
  }
  return out;
}

const placeholders = (s: string) => [...s.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((m) => m[1]).sort();

describe('i18n dictionaries', () => {
  const enLeaves = leaves(en as unknown as Tree);
  const arLeaves = leaves(ar as unknown as Tree);

  it('have identical key sets', () => {
    expect([...arLeaves.keys()].sort()).toEqual([...enLeaves.keys()].sort());
  });

  it('use the same interpolation placeholders in both languages', () => {
    const mismatches = [...enLeaves].filter(([k, v]) => placeholders(v).join() !== placeholders(arLeaves.get(k) ?? '').join()).map(([k]) => k);
    expect(mismatches).toEqual([]);
  });

  it('have no empty strings', () => {
    const empty = [...enLeaves, ...arLeaves].filter(([, v]) => !v.trim()).map(([k]) => k);
    expect(empty).toEqual([]);
  });

  it('cover every API error code used by the seat map availability check', () => {
    for (const code of ['SHOWTIME_NOT_SCHEDULED', 'MOVIE_NOT_BOOKABLE', 'BOOKING_NOT_OPEN', 'BOOKING_CLOSED', 'BOOKING_CUTOFF_PASSED']) {
      expect(enLeaves.has(`errors.${code}`)).toBe(true);
    }
  });
});
