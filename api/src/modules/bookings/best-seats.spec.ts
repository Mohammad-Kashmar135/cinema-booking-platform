import { DEFAULT_HALL_LAYOUT, expandLayout, seatGroup } from '../halls/layout';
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

const numbers = (labels: string[]) => labels.map((l) => Number(l.slice(1)));
const allLabels = () => expandLayout(DEFAULT_HALL_LAYOUT).flatMap((l) => l.sections.flatMap((s) => s.seats.map((x) => x.label)));

describe('bestAvailableSeats', () => {
  it('chooses a block in the middle row (B) inside one of the two centre groups (5 and 6)', () => {
    for (const count of [1, 2, 3, 4, 6, 9]) {
      const labels = bestAvailableSeats(map(), count).map((s) => s.label);
      expect(labels).toHaveLength(count);
      expect(labels.every((l) => l.startsWith('B'))).toBe(true);
      const groups = new Set(numbers(labels).map((n) => seatGroup(n)));
      expect(groups.size).toBe(1); // never split by an aisle
      expect([5, 6]).toContain([...groups][0]);
    }
  });

  it('puts a pair next to the row centre, in group 5 when both centre groups are free', () => {
    expect(bestAvailableSeats(map(), 2).map((s) => s.label)).toEqual(['B44', 'B45']);
  });

  it('moves to the other centre group when the first one is taken', () => {
    const labels = bestAvailableSeats(map(['B44', 'B45']), 2).map((s) => s.label);
    expect(labels).toEqual(['B46', 'B47']);
  });

  it('never seats a small party across an aisle while a same-group block exists elsewhere', () => {
    // Only B45 | aisle | B46 are free in the middle row; rows A and C are fully free.
    const takenInB = allLabels().filter((l) => l.startsWith('B') && !['B45', 'B46'].includes(l));
    const labels = bestAvailableSeats(map(takenInB), 2).map((s) => s.label);
    expect(labels).toHaveLength(2);
    expect(labels).not.toEqual(['B45', 'B46']);
    expect(new Set(numbers(labels).map((n) => seatGroup(n))).size).toBe(1);
  });

  it('crosses an aisle only when no block fits inside a single group', () => {
    // A party of 10 cannot fit in a group of 9, so a crossing block is accepted in the middle row.
    const labels = bestAvailableSeats(map(), 10).map((s) => s.label);
    expect(labels).toHaveLength(10);
    expect(labels.every((l) => l.startsWith('B'))).toBe(true);
    const nums = numbers(labels);
    expect(nums[nums.length - 1] - nums[0]).toBe(9);
  });

  it('respects a preferred level (balcony centre section first, no grouping there)', () => {
    expect(bestAvailableSeats(map(), 2, 'BALCONY').map((s) => s.label)).toEqual(['D2-08', 'D2-09']);
  });

  it('falls back to the best individual seats when no contiguous block exists', () => {
    const allButFew = allLabels().filter((l) => !['A01', 'A03', 'C90'].includes(l));
    const res = bestAvailableSeats(map(allButFew), 2);
    expect(res).toHaveLength(2);
    expect(res.every((s) => s.state === 'AVAILABLE')).toBe(true);
  });

  it('returns nothing when there are not enough seats', () => {
    expect(bestAvailableSeats(map(allLabels()), 1)).toEqual([]);
  });
});
