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

/** ROW style → A1…A80; SECTION style → D1-01…D1-17. */
export function seatLabel(sectionCode: string, n: number, style: LabelStyle): string {
  return style === 'ROW' ? `${sectionCode}${n}` : `${sectionCode}-${String(n).padStart(2, '0')}`;
}

/**
 * The initial 290-seat hall: Ground Floor rows A–C × 80 (aisles between rows only) and a
 * Balcony split into sections D1 (17), D2 (17), D3 (16) with no internal aisles.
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
      seatCount: 80,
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
