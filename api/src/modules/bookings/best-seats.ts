import { seatGroup } from '../halls/layout';

export interface MapSeat {
  id: string;
  label: string;
  number: number;
  state: string;
}
export interface MapSection {
  code: string;
  seats: MapSeat[];
}
export interface MapLevel {
  code: string;
  sections: MapSection[];
}

/** Middle rows/sections first; ties prefer the row further from the screen. */
function sectionPriority(count: number): number[] {
  const center = (count - 1) / 2;
  return Array.from({ length: count }, (_, i) => i).sort((a, b) => {
    const d = Math.abs(a - center) - Math.abs(b - center);
    return d !== 0 ? d : b - a;
  });
}

/** A block that spans a Ground Floor aisle is worse than any block that stays inside one group. */
const AISLE_CROSSING_PENALTY = 100_000;

/**
 * "Best available" selection: the contiguous block of `count` available seats closest to the
 * centre of the most central row, searching the preferred level first. Falls back to the
 * most central individual seats when no contiguous block exists.
 *
 * Ground Floor rows are drawn in groups of 9 separated by aisles (10 groups per row), so a block
 * is only "contiguous" for the party if it stays inside one group; blocks that cross an aisle are
 * heavily penalised. The middle row (B) is searched first and, because the row centre sits between
 * groups 5 and 6, those two centre groups are preferred (group 5 wins ties).
 */
export function bestAvailableSeats(levels: MapLevel[], count: number, preferredLevel?: string): MapSeat[] {
  if (count < 1) return [];
  const ordered = preferredLevel
    ? levels.filter((l) => l.code === preferredLevel)
    : [...levels.filter((l) => l.code === 'GROUND'), ...levels.filter((l) => l.code !== 'GROUND')];

  for (const level of ordered) {
    let best: { score: number; seats: MapSeat[] } | null = null;
    const priority = sectionPriority(level.sections.length);
    const grouped = level.code === 'GROUND';
    priority.forEach((sectionIndex, rank) => {
      const seats = [...level.sections[sectionIndex].seats].sort((a, b) => a.number - b.number);
      const center = (seats.length - 1) / 2;
      for (let start = 0; start + count <= seats.length; start++) {
        const block = seats.slice(start, start + count);
        if (!block.every((s) => s.state === 'AVAILABLE')) continue;
        const blockCenter = start + (count - 1) / 2;
        const crossings = grouped ? seatGroup(block[block.length - 1].number) - seatGroup(block[0].number) : 0;
        const score = rank * 10_000 + crossings * AISLE_CROSSING_PENALTY + Math.abs(blockCenter - center);
        if (!best || score < best.score) best = { score, seats: block };
      }
    });
    if (best) return (best as { seats: MapSeat[] }).seats;
  }

  // Fallback: individually best seats across the searched levels.
  const scored: { score: number; seat: MapSeat }[] = [];
  ordered.forEach((level, li) => {
    const priority = sectionPriority(level.sections.length);
    priority.forEach((sectionIndex, rank) => {
      const seats = level.sections[sectionIndex].seats;
      const center = (seats.length - 1) / 2;
      seats.forEach((s, i) => {
        if (s.state === 'AVAILABLE') scored.push({ score: li * 1_000_000 + rank * 10_000 + Math.abs(i - center), seat: s });
      });
    });
  });
  if (scored.length < count) return [];
  return scored
    .sort((a, b) => a.score - b.score)
    .slice(0, count)
    .map((s) => s.seat);
}
