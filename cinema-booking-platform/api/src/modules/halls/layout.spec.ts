import { DEFAULT_HALL_LAYOUT, expandLayout, layoutCapacity, seatLabel } from './layout';

describe('initial hall layout', () => {
  const expanded = expandLayout(DEFAULT_HALL_LAYOUT);
  const labels = expanded.flatMap((l) => l.sections.flatMap((s) => s.seats.map((x) => x.label)));

  it('has exactly 290 seats: 240 on the Ground Floor and 50 on the Balcony', () => {
    expect(layoutCapacity(DEFAULT_HALL_LAYOUT)).toBe(290);
    expect(labels).toHaveLength(290);
    const [ground, balcony] = expanded;
    expect(ground.sections.reduce((n, s) => n + s.seats.length, 0)).toBe(240);
    expect(balcony.sections.reduce((n, s) => n + s.seats.length, 0)).toBe(50);
  });

  it('labels rows A1–C80 and balcony sections D1-01–D3-16', () => {
    expect(labels.slice(0, 2)).toEqual(['A1', 'A2']);
    expect(labels).toContain('A80');
    expect(labels).toContain('C80');
    expect(labels).not.toContain('A81');
    expect(labels).toContain('D1-17');
    expect(labels).toContain('D2-17');
    expect(labels).toContain('D3-16');
    expect(labels).not.toContain('D3-17');
    expect(new Set(labels).size).toBe(290);
  });

  it('formats labels by style', () => {
    expect(seatLabel('B', 7, 'ROW')).toBe('B7');
    expect(seatLabel('D2', 7, 'SECTION')).toBe('D2-07');
  });
});
