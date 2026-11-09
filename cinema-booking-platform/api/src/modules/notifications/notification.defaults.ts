import { NotificationChannel, NotificationType } from '@prisma/client';

export interface TemplateDefault {
  subjectEn: string;
  subjectAr: string;
  bodyEn: string;
  bodyAr: string;
}

/** Variables available to every template. Event-specific variables are listed per type. */
export const COMMON_VARS = ['name', 'cinema', 'link'];

export const TEMPLATE_VARIABLES: Record<NotificationType, string[]> = {
  BOOKING_CONFIRMATION: ['bookingNumber', 'movie', 'showtime', 'hall', 'seats', 'total'],
  PAYMENT_CONFIRMATION: ['bookingNumber', 'amount', 'method'],
  TICKET_ISSUED: ['bookingNumber', 'movie', 'showtime', 'seats', 'ticketCount'],
  SHOWTIME_REMINDER: ['bookingNumber', 'movie', 'showtime', 'hall', 'seats', 'hours'],
  DISCOUNT_ALERT: ['discount', 'movie', 'endsAt'],
  NEW_MOVIE: ['movie', 'releaseDate'],
  SHOWTIME_CHANGED: ['bookingNumber', 'movie', 'showtime', 'previousShowtime', 'change', 'resolution'],
  SEAT_AVAILABLE: ['movie', 'showtime'],
  OTP_CODE: [],
  BACKUP_FAILED: ['filename', 'error'],
};

/** Default enabled channels per event type (Super Admin can change them). */
export const DEFAULT_CHANNELS: Record<NotificationType, NotificationChannel[]> = {
  BOOKING_CONFIRMATION: ['IN_APP', 'EMAIL'],
  PAYMENT_CONFIRMATION: ['IN_APP'],
  TICKET_ISSUED: ['IN_APP', 'EMAIL'],
  SHOWTIME_REMINDER: ['IN_APP', 'EMAIL'],
  DISCOUNT_ALERT: ['IN_APP'],
  NEW_MOVIE: ['IN_APP'],
  SHOWTIME_CHANGED: ['IN_APP', 'EMAIL'],
  SEAT_AVAILABLE: ['IN_APP', 'EMAIL'],
  OTP_CODE: ['EMAIL', 'SMS'],
  BACKUP_FAILED: ['IN_APP', 'EMAIL'],
};

/** Templates are shared by EMAIL and IN_APP channels unless edited separately. */
export const DEFAULT_TEMPLATES: Record<Exclude<NotificationType, 'OTP_CODE'>, TemplateDefault> = {
  BOOKING_CONFIRMATION: {
    subjectEn: 'Booking {{bookingNumber}} confirmed',
    subjectAr: 'تم تأكيد الحجز {{bookingNumber}}',
    bodyEn: 'Hi {{name}}, your booking {{bookingNumber}} for {{movie}} on {{showtime}} ({{hall}}) is confirmed. Seats: {{seats}}. Total: {{total}}.',
    bodyAr: 'مرحباً {{name}}، تم تأكيد حجزك {{bookingNumber}} لفيلم {{movie}} بتاريخ {{showtime}} ({{hall}}). المقاعد: {{seats}}. الإجمالي: {{total}}.',
  },
  PAYMENT_CONFIRMATION: {
    subjectEn: 'Payment received for {{bookingNumber}}',
    subjectAr: 'تم استلام الدفع للحجز {{bookingNumber}}',
    bodyEn: 'We received your payment of {{amount}} via {{method}} for booking {{bookingNumber}}.',
    bodyAr: 'استلمنا دفعتك بقيمة {{amount}} عبر {{method}} للحجز {{bookingNumber}}.',
  },
  TICKET_ISSUED: {
    subjectEn: 'Your tickets for {{movie}}',
    subjectAr: 'تذاكرك لفيلم {{movie}}',
    bodyEn: 'Your {{ticketCount}} ticket(s) for {{movie}} on {{showtime}} are ready (seats {{seats}}). Show the QR code at the entrance. Tickets are attached as PDF.',
    bodyAr: 'تذاكرك ({{ticketCount}}) لفيلم {{movie}} بتاريخ {{showtime}} جاهزة (المقاعد {{seats}}). أبرز رمز QR عند الدخول. التذاكر مرفقة بصيغة PDF.',
  },
  SHOWTIME_REMINDER: {
    subjectEn: 'Reminder: {{movie}} starts soon',
    subjectAr: 'تذكير: فيلم {{movie}} يبدأ قريباً',
    bodyEn: 'Hi {{name}}, {{movie}} starts on {{showtime}} in {{hall}}. Your seats: {{seats}}. See you there!',
    bodyAr: 'مرحباً {{name}}، يبدأ فيلم {{movie}} بتاريخ {{showtime}} في {{hall}}. مقاعدك: {{seats}}. نراك هناك!',
  },
  DISCOUNT_ALERT: {
    subjectEn: 'New offer: {{discount}}',
    subjectAr: 'عرض جديد: {{discount}}',
    bodyEn: 'Enjoy {{discount}} on {{movie}} until {{endsAt}}.',
    bodyAr: 'استمتع بـ {{discount}} على {{movie}} حتى {{endsAt}}.',
  },
  NEW_MOVIE: {
    subjectEn: 'Now at the cinema: {{movie}}',
    subjectAr: 'جديد في السينما: {{movie}}',
    bodyEn: '{{movie}} has just been added. Check showtimes and book your seats.',
    bodyAr: 'تمت إضافة فيلم {{movie}}. تصفح مواعيد العرض واحجز مقعدك.',
  },
  SHOWTIME_CHANGED: {
    subjectEn: 'Change to your booking {{bookingNumber}}',
    subjectAr: 'تغيير على حجزك {{bookingNumber}}',
    bodyEn: 'The showtime of {{movie}} (previously {{previousShowtime}}) has changed: {{change}}. {{resolution}}',
    bodyAr: 'تغيّر موعد عرض فيلم {{movie}} (الموعد السابق {{previousShowtime}}): {{change}}. {{resolution}}',
  },
  SEAT_AVAILABLE: {
    subjectEn: 'Seats available for {{movie}}',
    subjectAr: 'مقاعد متاحة لفيلم {{movie}}',
    bodyEn: 'Good news! Seats are now available for {{movie}} on {{showtime}}. Book before they go.',
    bodyAr: 'خبر سار! أصبحت هناك مقاعد متاحة لفيلم {{movie}} بتاريخ {{showtime}}. احجز قبل نفادها.',
  },
  BACKUP_FAILED: {
    subjectEn: 'Database backup failed',
    subjectAr: 'فشل النسخ الاحتياطي لقاعدة البيانات',
    bodyEn: 'Backup {{filename}} failed: {{error}}',
    bodyAr: 'فشلت النسخة الاحتياطية {{filename}}: {{error}}',
  },
};

export const SAMPLE_VARS: Record<string, string> = {
  name: 'Lina',
  cinema: 'Salamiyah Cinema',
  link: 'http://localhost:5173/account/tickets',
  bookingNumber: 'CB-7KQ2M9XA',
  movie: 'Dune: Part Two',
  showtime: '2026-11-20 19:30',
  previousShowtime: '2026-11-20 17:00',
  hall: 'Hall 1',
  seats: 'A12, A13',
  total: '102,000 SYP',
  amount: '102,000 SYP',
  method: 'Sham Cash',
  ticketCount: '2',
  hours: '24',
  discount: '20%',
  endsAt: '2026-11-30',
  releaseDate: '2026-11-15',
  change: 'cancelled',
  resolution: 'A full refund has been issued.',
  filename: 'backup-2026-11-06.dump.enc',
  error: 'pg_dump exited with code 1',
};
