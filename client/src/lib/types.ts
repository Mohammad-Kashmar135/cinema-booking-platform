export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface Profile {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  avatarUrl: string | null;
  preferredLanguage: 'ar' | 'en';
  preferredTheme?: 'dark' | 'light' | null;
  emailVerified: boolean;
  phoneVerified: boolean;
  hasPassword: boolean;
  googleLinked: boolean;
  status: string;
  roles: string[];
  permissions: string[];
  isStaff: boolean;
  createdAt: string;
}

export interface Genre {
  id: string;
  slug: string;
  nameEn: string;
  nameAr: string;
}

export interface Movie {
  id: string;
  title: string;
  titleAr: string | null;
  originalTitle?: string | null;
  description?: string;
  descriptionAr?: string | null;
  posterUrl: string | null;
  trailerUrl?: string | null;
  durationMinutes: number;
  director?: string | null;
  cast?: string[];
  ageRating: string | null;
  originalLanguage?: string | null;
  audioLanguage?: string | null;
  subtitleLanguages?: string[];
  releaseDate: string | null;
  bookingStartAt?: string | null;
  bookingEndAt?: string | null;
  status: 'COMING_SOON' | 'AVAILABLE' | 'FINISHED';
  isPublished?: boolean;
  genres?: { genre: Genre }[];
  media?: { id: string; type: 'POSTER' | 'IMAGE' | 'TRAILER'; url: string; caption?: string | null; mimeType?: string | null }[];
  showtimes?: Showtime[];
  bookable?: boolean;
  ticketsSold?: number;
}

export interface Showtime {
  id: string;
  movieId: string;
  hallId: string;
  startsAt: string;
  endsAt: string;
  status: 'SCHEDULED' | 'CANCELLED' | 'COMPLETED';
  audioLanguage?: string | null;
  subtitleLanguage?: string | null;
  bookingCutoffMin: number;
  cleaningBufferMin?: number;
  movie?: Movie;
  hall?: { id: string; nameEn: string; nameAr: string };
  format?: { id?: string; code: string; nameEn: string; nameAr: string; basePrice?: number };
  bookable?: boolean;
  unavailableReason?: string;
  bookingClosesAt?: string;
}

export type SeatState = 'AVAILABLE' | 'HELD' | 'SOLD' | 'BLOCKED';
export interface MapSeat {
  id: string;
  label: string;
  number: number;
  state: SeatState;
  price: number;
}
export interface MapSection {
  id: string;
  code: string;
  nameEn: string;
  nameAr: string;
  seats: MapSeat[];
}
export interface MapLevel {
  id: string;
  code: string;
  nameEn: string;
  nameAr: string;
  sections: MapSection[];
}
export interface SeatMap {
  showtimeId: string;
  bookable: boolean;
  unavailableReason?: string;
  available: number;
  levels: MapLevel[];
}

export interface Quote {
  seats: { seatId: string; label: string; levelCode: string; sectionCode: string; price: number }[];
  subtotal: number;
  discountAmount: number;
  serviceFee: number;
  tax: number;
  total: number;
  appliedDiscount: { kind: 'DISCOUNT' | 'PROMO_CODE'; label: string; type: string; value: number; amount: number } | null;
}

export interface Payment {
  id: string;
  method: 'MOCK' | 'CASH' | 'SHAM_CASH' | 'WALLET';
  status: string;
  amount: number;
  refundedAmount: number;
  createdAt: string;
  externalRef?: string | null;
  refunds?: { id: string; amount: number; destination: string; reason: string; createdAt: string }[];
}

export interface Booking {
  id: string;
  bookingNumber: string;
  userId: string | null;
  status: 'PENDING_PAYMENT' | 'CONFIRMED' | 'CANCELLED' | 'EXPIRED';
  source: 'ONLINE' | 'BOX_OFFICE';
  customerName: string;
  customerPhone: string | null;
  customerEmail: string | null;
  holdExpiresAt: string | null;
  payAtVenue?: boolean;
  subtotal: number;
  discountAmount: number;
  serviceFee: number;
  tax: number;
  total: number;
  createdAt: string;
  confirmedAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  cancelSource: string | null;
  seats: { id: string; seatLabel: string; levelCode: string; sectionCode: string; price: number; status: string }[];
  showtime: Showtime & { movie: Movie };
  payments?: Payment[];
  tickets?: { id: string; status: string; bookingSeatId: string; usedAt: string | null }[];
  promoCode?: { code: string } | null;
  discount?: { nameEn: string; nameAr: string } | null;
  createdBy?: { id: string; name: string } | null;
  cancelledBy?: { id: string; name: string } | null;
}

export interface Ticket {
  id: string;
  status: 'VALID' | 'USED' | 'CANCELLED';
  qrPayload: string;
  usedAt: string | null;
  bookingId: string;
  bookingNumber: string;
  movie: { id: string; title: string; titleAr: string | null; posterUrl: string | null; ageRating: string | null };
  showtime: { id: string; startsAt: string; endsAt: string; format: string };
  hall: { nameEn: string; nameAr: string };
  level: { code: string; nameEn: string; nameAr: string };
  row: { code: string; nameEn: string; nameAr: string };
  seat: string;
  price: number;
}

export interface PublicSettings {
  currency: 'SYP';
  timezone: string;
  cinema: {
    nameEn: string;
    nameAr: string;
    logoUrl: string | null;
    addressEn: string;
    addressAr: string;
    phone: string;
    email: string;
    operatingHoursEn: string;
    operatingHoursAr: string;
  };
  whatsapp: { enabled: boolean; number: string; messageEn: string; messageAr: string };
  fees: { serviceFee: { enabled: boolean; type: string; value: number }; tax: { enabled: boolean; type: string; value: number } };
  booking: { holdMinutes: number; inCinemaHoldMinutes: number; maxSeatsPerBooking: number; ticketPolicyEn: string; ticketPolicyAr: string };
}

export interface Banner {
  id: string;
  titleEn: string;
  titleAr: string;
  descriptionEn: string | null;
  descriptionAr: string | null;
  imageUrl: string;
  zone: 'HERO' | 'HOME_TOP' | 'HOME_MIDDLE' | 'HOME_BOTTOM';
  movieId: string | null;
  showtimeId: string | null;
  startsAt?: string | null;
  endsAt?: string | null;
  isActive?: boolean;
  sortOrder?: number;
}
