import { DEFAULT_HALL_LAYOUT, expandLayout, GROUND_GROUP_SIZE, layoutCapacity, seatGroup, seatLabel } from './layout';

describe('hall layout', () => {
  const expanded = expandLayout(DEFAULT_HALL_LAYOUT);
  const labels = expanded.flatMap((l) => l.sections.flatMap((s) => s.seats.map((x) => x.label)));

  it('has exactly 320 seats: 270 on the Ground Floor and 50 on the Balcony', () => {
    expect(layoutCapacity(DEFAULT_HALL_LAYOUT)).toBe(320);
    expect(labels).toHaveLength(320);
    const [ground, balcony] = expanded;
    expect(ground.sections.reduce((n, s) => n + s.seats.length, 0)).toBe(270);
    expect(balcony.sections.reduce((n, s) => n + s.seats.length, 0)).toBe(50);
  });

  it('arranges the Ground Floor as rows A, B and C of 90 seats each', () => {
    const [ground] = expanded;
    expect(ground.sections.map((s) => [s.code, s.seats.length])).toEqual([['A', 90], ['B', 90], ['C', 90]]);
    expect(labels.slice(0, 2)).toEqual(['A01', 'A02']);
    for (const l of ['A01', 'A80', 'A90', 'B90', 'C01', 'C90']) expect(labels).toContain(l);
    expect(labels).not.toContain('A91');
    expect(labels).not.toContain('C91');
  });

  it('keeps the Balcony exactly as before (D1-01–D1-17, D2-01–D2-17, D3-01–D3-16)', () => {
    const balcony = expanded[1];
    expect(balcony.sections.map((s) => [s.code, s.seats.length])).toEqual([['D1', 17], ['D2', 17], ['D3', 16]]);
    expect(balcony.sections[0].seats[0].label).toBe('D1-01');
    expect(labels).toContain('D1-17');
    expect(labels).toContain('D2-17');
    expect(labels).toContain('D3-16');
    expect(labels).not.toContain('D3-17');
  });

  it('has unique labels', () => {
    expect(new Set(labels).size).toBe(320);
  });

  it('formats labels by style', () => {
    expect(seatLabel('B', 7, 'ROW')).toBe('B07');
    expect(seatLabel('B', 17, 'ROW')).toBe('B17');
    expect(seatLabel('D2', 7, 'SECTION')).toBe('D2-07');
  });

  it('splits each Ground Floor row into 10 groups of 9 seats', () => {
    expect(GROUND_GROUP_SIZE).toBe(9);
    const rowA = expanded[0].sections[0].seats;
    const groups = new Map<number, number>();
    for (const s of rowA) groups.set(seatGroup(s.number), (groups.get(seatGroup(s.number)) ?? 0) + 1);
    expect([...groups.keys()]).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect([...groups.values()].every((n) => n === 9)).toBe(true);
    expect([seatGroup(1), seatGroup(9), seatGroup(10), seatGroup(45), seatGroup(46), seatGroup(90)]).toEqual([1, 1, 2, 5, 6, 10]);
  });
});
