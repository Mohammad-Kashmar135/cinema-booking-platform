export type LabelStyle = 'ROW' | 'SECTION';

export interface SectionSpec {
  code: string;
  nameEn: string;
  nameAr: string;
  seatCount: number;
  labelStyle: LabelStyle;
}

export interface LevelSpec {
  code: string;
  nameEn: string;
  nameAr: string;
  sections: SectionSpec[];
}

/**
 * Ground Floor rows are drawn as groups of this many seats side by side, with a visual aisle
 * after every group (10 groups × 9 seats = 90 seats per row). Grouping is purely presentational:
 * the group of a seat is derived from its row number, so no data model change is needed.
 */
export const GROUND_GROUP_SIZE = 9;

/** 1-based group index of a seat number within a grouped row (seat 1–9 → group 1, 10–18 → group 2 …). */
export function seatGroup(seatNumber: number, groupSize = GROUND_GROUP_SIZE): number {
  return Math.floor((seatNumber - 1) / groupSize) + 1;
}

/** ROW style → A01…A90 (zero-padded to 2 digits, same visual weight as the Balcony); SECTION style → D1-01…D1-17. */
export function seatLabel(sectionCode: string, n: number, style: LabelStyle): string {
  return style === 'ROW' ? `${sectionCode}${String(n).padStart(2, '0')}` : `${sectionCode}-${String(n).padStart(2, '0')}`;
}

/**
 * The hall layout: Ground Floor rows A–C × 90 seats (10 groups of 9, an aisle after every group,
 * 270 seats) and a Balcony split into sections D1 (17), D2 (17), D3 (16) with no internal aisles
 * (50 seats) — 320 seats in total.
 */
export const DEFAULT_HALL_LAYOUT: LevelSpec[] = [
  {
    code: 'GROUND',
    nameEn: 'Ground Floor',
    nameAr: 'الطابق الأرضي',
    sections: ['A', 'B', 'C'].map((row) => ({
      code: row,
      nameEn: `Row ${row}`,
      nameAr: `الصف ${row}`,
      seatCount: 90,
      labelStyle: 'ROW' as const,
    })),
  },
  {
    code: 'BALCONY',
    nameEn: 'Balcony',
    nameAr: 'البلكون',
    sections: [
      { code: 'D1', nameEn: 'Section D1', nameAr: 'القسم D1', seatCount: 17, labelStyle: 'SECTION' },
      { code: 'D2', nameEn: 'Section D2', nameAr: 'القسم D2', seatCount: 17, labelStyle: 'SECTION' },
      { code: 'D3', nameEn: 'Section D3', nameAr: 'القسم D3', seatCount: 16, labelStyle: 'SECTION' },
    ],
  },
];

export function layoutCapacity(levels: LevelSpec[]): number {
  return levels.reduce((sum, l) => sum + l.sections.reduce((s, sec) => s + sec.seatCount, 0), 0);
}

export function expandLayout(levels: LevelSpec[]) {
  let order = 0;
  return levels.map((level, li) => ({
    ...level,
    sortOrder: li,
    sections: level.sections.map((section, si) => ({
      ...section,
      sortOrder: si,
      seats: Array.from({ length: section.seatCount }, (_, i) => ({
        number: i + 1,
        label: seatLabel(section.code, i + 1, section.labelStyle),
        sortOrder: order++,
      })),
    })),
  }));
}
