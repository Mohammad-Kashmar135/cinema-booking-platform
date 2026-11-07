import { DEFAULT_HALL_LAYOUT, expandLayout } from '../halls/layout';
import { bestAvailableSeats, MapLevel } from './best-seats';

function map(taken: string[] = []): MapLevel[] {
  return expandLayout(DEFAULT_HALL_LAYOUT).map((l) => ({
    code: l.code,
    sections: l.sections.map((s) => ({
      code: s.code,
      seats: s.seats.map((seat) => ({ id: seat.label, label: seat.label, number: seat.number, state: taken.includes(seat.label) ? 'SOLD' : 'AVAILABLE' })),
    })),
  }));
}

describe('bestAvailableSeats', () => {
  it('chooses a contiguous block in the middle of the middle row', () => {
    expect(bestAvailableSeats(map(), 2).map((s) => s.label)).toEqual(['B40', 'B41']);
    const three = bestAvailableSeats(map(), 3).map((s) => s.label);
    expect(three).toEqual(expect.arrayContaining(['B40', 'B41']));
    expect(three).toHaveLength(3);
  });

  it('moves sideways when the centre is taken', () => {
    const labels = bestAvailableSeats(map(['B40', 'B41']), 2).map((s) => s.label);
    expect(labels).toHaveLength(2);
    expect(labels).not.toContain('B40');
    expect(Math.abs(Number(labels[0].slice(1)) - 40)).toBeLessThanOrEqual(3);
  });

  it('respects a preferred level (balcony centre section first)', () => {
    expect(bestAvailableSeats(map(), 2, 'BALCONY').map((s) => s.label)).toEqual(['D2-08', 'D2-09']);
  });

  it('falls back to the best individual seats when no contiguous block exists', () => {
    const allButFew = expandLayout(DEFAULT_HALL_LAYOUT)
      .flatMap((l) => l.sections.flatMap((s) => s.seats.map((x) => x.label)))
      .filter((l) => !['A1', 'A3', 'C80'].includes(l));
    const res = bestAvailableSeats(map(allButFew), 2);
    expect(res).toHaveLength(2);
    expect(res.every((s) => s.state === 'AVAILABLE')).toBe(true);
  });

  it('returns nothing when there are not enough seats', () => {
    const all = expandLayout(DEFAULT_HALL_LAYOUT).flatMap((l) => l.sections.flatMap((s) => s.seats.map((x) => x.label)));
    expect(bestAvailableSeats(map(all), 1)).toEqual([]);
  });
});
