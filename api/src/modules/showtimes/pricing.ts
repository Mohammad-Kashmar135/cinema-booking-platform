/**
 * Pure pricing functions (no I/O) so they can be unit-tested exhaustively.
 */

export interface PriceRuleLike {
  id: string;
  formatId: string | null;
  movieId: string | null;
  showtimeId: string | null;
  levelId: string | null;
  sectionId: string | null;
  amount: number;
}

export interface SeatLike {
  id: string;
  levelId: string;
  sectionId: string;
}

export interface ShowtimeLike {
  id: string;
  movieId: string;
  formatId: string;
}

/** Higher = more specific. Scope dominates (showtime > movie > format), then section > level > whole scope. */
export function ruleSpecificity(rule: PriceRuleLike): number {
  const scope = rule.showtimeId ? 3 : rule.movieId ? 2 : 1;
  const within = rule.sectionId ? 3 : rule.levelId ? 2 : 1;
  return scope * 10 + within;
}

export function ruleMatches(rule: PriceRuleLike, st: ShowtimeLike, seat: SeatLike): boolean {
  if (rule.showtimeId && rule.showtimeId !== st.id) return false;
  if (rule.movieId && rule.movieId !== st.movieId) return false;
  if (rule.formatId && rule.formatId !== st.formatId) return false;
  if (rule.sectionId && rule.sectionId !== seat.sectionId) return false;
  if (rule.levelId && rule.levelId !== seat.levelId) return false;
  return true;
}

/** Resolves the price of each seat: most specific matching rule, else the format base price. */
export function resolveSeatPrices(
  st: ShowtimeLike,
  seats: SeatLike[],
  rules: PriceRuleLike[],
  formatBasePrice: number,
): Map<string, { price: number; ruleId: string | null }> {
  const sorted = [...rules].sort((a, b) => ruleSpecificity(b) - ruleSpecificity(a));
  const out = new Map<string, { price: number; ruleId: string | null }>();
  for (const seat of seats) {
    const rule = sorted.find((r) => ruleMatches(r, st, seat));
    out.set(seat.id, rule ? { price: rule.amount, ruleId: rule.id } : { price: formatBasePrice, ruleId: null });
  }
  return out;
}

export type FeeType = 'FIXED' | 'PERCENTAGE';
export interface FeeSetting {
  enabled: boolean;
  type: FeeType;
  value: number;
}

export interface DiscountCandidate {
  kind: 'DISCOUNT' | 'PROMO_CODE';
  id: string;
  label: string;
  type: 'PERCENTAGE' | 'FIXED';
  value: number;
  minBookingValue: number;
}

export function discountAmount(candidate: DiscountCandidate, subtotal: number): number {
  if (subtotal < candidate.minBookingValue) return 0;
  const raw = candidate.type === 'PERCENTAGE' ? Math.floor((subtotal * candidate.value) / 100) : candidate.value;
  return Math.max(0, Math.min(subtotal, raw));
}

/** Discounts never stack: only the single best eligible candidate is applied. Ties prefer automatic discounts. */
export function pickBestDiscount(candidates: DiscountCandidate[], subtotal: number): { candidate: DiscountCandidate; amount: number } | null {
  let best: { candidate: DiscountCandidate; amount: number } | null = null;
  for (const c of candidates) {
    const amount = discountAmount(c, subtotal);
    if (amount <= 0) continue;
    if (!best || amount > best.amount || (amount === best.amount && c.kind === 'DISCOUNT' && best.candidate.kind !== 'DISCOUNT')) {
      best = { candidate: c, amount };
    }
  }
  return best;
}

export function feeAmount(fee: FeeSetting, base: number): number {
  if (!fee.enabled || fee.value <= 0) return 0;
  return fee.type === 'FIXED' ? Math.round(fee.value) : Math.round((base * fee.value) / 100);
}

export interface Totals {
  subtotal: number;
  discountAmount: number;
  serviceFee: number;
  tax: number;
  total: number;
}

/**
 * subtotal → minus discount → plus service fee (fixed per booking or % of discounted amount)
 * → plus tax (% of discounted amount + service fee, or fixed). All values are whole SYP.
 */
export function computeTotals(subtotal: number, discount: number, fees: { serviceFee: FeeSetting; tax: FeeSetting }): Totals {
  const discounted = Math.max(0, subtotal - discount);
  const serviceFee = discounted > 0 ? feeAmount(fees.serviceFee, discounted) : 0;
  const tax = discounted > 0 ? feeAmount(fees.tax, discounted + serviceFee) : 0;
  return { subtotal, discountAmount: subtotal - discounted, serviceFee, tax, total: discounted + serviceFee + tax };
}
