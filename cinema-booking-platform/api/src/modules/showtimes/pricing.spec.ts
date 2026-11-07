import { computeTotals, discountAmount, DiscountCandidate, feeAmount, pickBestDiscount, resolveSeatPrices, ruleSpecificity } from './pricing';

const st = { id: 'st1', movieId: 'm1', formatId: 'f1' };
const seatA = { id: 'a1', levelId: 'ground', sectionId: 'rowA' };
const seatB = { id: 'b1', levelId: 'ground', sectionId: 'rowB' };
const seatD = { id: 'd1', levelId: 'balcony', sectionId: 'D1' };
const rule = (over: Partial<Parameters<typeof ruleSpecificity>[0]>) => ({
  id: Math.random().toString(36),
  formatId: null,
  movieId: null,
  showtimeId: null,
  levelId: null,
  sectionId: null,
  amount: 0,
  ...over,
});

describe('seat pricing hierarchy', () => {
  it('falls back to the format base price', () => {
    const prices = resolveSeatPrices(st, [seatA], [], 50_000);
    expect(prices.get('a1')).toEqual({ price: 50_000, ruleId: null });
  });

  it('applies a higher balcony (level) price over the format default', () => {
    const rules = [rule({ formatId: 'f1', amount: 50_000 }), rule({ formatId: 'f1', levelId: 'balcony', amount: 65_000 })];
    const prices = resolveSeatPrices(st, [seatA, seatD], rules, 40_000);
    expect(prices.get('a1')!.price).toBe(50_000);
    expect(prices.get('d1')!.price).toBe(65_000);
  });

  it('prefers showtime > movie > format, and section > level within a scope', () => {
    const rules = [
      rule({ formatId: 'f1', sectionId: 'rowA', amount: 1 }),
      rule({ movieId: 'm1', amount: 2 }),
      rule({ movieId: 'm1', levelId: 'ground', amount: 3 }),
      rule({ showtimeId: 'st1', amount: 4 }),
      rule({ showtimeId: 'st1', sectionId: 'rowB', amount: 5 }),
    ];
    const prices = resolveSeatPrices(st, [seatA, seatB, seatD], rules, 0);
    expect(prices.get('a1')!.price).toBe(4);
    expect(prices.get('b1')!.price).toBe(5);
    expect(prices.get('d1')!.price).toBe(4);
  });

  it('ignores rules that target another movie, showtime or format', () => {
    const rules = [rule({ movieId: 'other', amount: 9 }), rule({ showtimeId: 'st2', amount: 8 }), rule({ formatId: 'f2', amount: 7 })];
    expect(resolveSeatPrices(st, [seatA], rules, 100).get('a1')!.price).toBe(100);
  });
});

describe('discounts never stack', () => {
  const pct = (value: number, min = 0): DiscountCandidate => ({ kind: 'DISCOUNT', id: `p${value}`, label: 'p', type: 'PERCENTAGE', value, minBookingValue: min });
  const fixed = (value: number, kind: DiscountCandidate['kind'] = 'PROMO_CODE'): DiscountCandidate => ({ kind, id: `f${value}`, label: 'f', type: 'FIXED', value, minBookingValue: 0 });

  it('computes percentage and fixed amounts capped at the subtotal', () => {
    expect(discountAmount(pct(15), 215_000)).toBe(32_250);
    expect(discountAmount(fixed(500_000), 100_000)).toBe(100_000);
    expect(discountAmount(pct(10, 200_000), 100_000)).toBe(0);
  });

  it('picks only the single best eligible candidate', () => {
    const best = pickBestDiscount([pct(10), fixed(25_000), pct(20)], 100_000);
    expect(best?.amount).toBe(25_000);
    expect(best?.candidate.id).toBe('f25000');
  });

  it('prefers the automatic discount on ties and returns null when nothing applies', () => {
    expect(pickBestDiscount([fixed(10_000, 'PROMO_CODE'), fixed(10_000, 'DISCOUNT')], 50_000)?.candidate.kind).toBe('DISCOUNT');
    expect(pickBestDiscount([pct(10, 1_000_000)], 50_000)).toBeNull();
  });
});

describe('fees and taxes', () => {
  it('supports fixed and percentage fees, disabled fees and rounding to whole SYP', () => {
    expect(feeAmount({ enabled: true, type: 'FIXED', value: 2000 }, 1)).toBe(2000);
    expect(feeAmount({ enabled: true, type: 'PERCENTAGE', value: 2.5 }, 99_999)).toBe(2500);
    expect(feeAmount({ enabled: false, type: 'FIXED', value: 2000 }, 1)).toBe(0);
  });

  it('computes the total as (subtotal − discount) + service fee + tax on both', () => {
    const totals = computeTotals(100_000, 10_000, {
      serviceFee: { enabled: true, type: 'PERCENTAGE', value: 10 },
      tax: { enabled: true, type: 'PERCENTAGE', value: 5 },
    });
    expect(totals).toEqual({ subtotal: 100_000, discountAmount: 10_000, serviceFee: 9_000, tax: 4_950, total: 103_950 });
  });

  it('charges no fees on a fully discounted booking', () => {
    expect(computeTotals(50_000, 50_000, { serviceFee: { enabled: true, type: 'FIXED', value: 2000 }, tax: { enabled: true, type: 'FIXED', value: 100 } }).total).toBe(0);
  });
});
