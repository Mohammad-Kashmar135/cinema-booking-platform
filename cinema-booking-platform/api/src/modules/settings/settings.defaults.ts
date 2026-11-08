export type FeeType = 'FIXED' | 'PERCENTAGE';

export interface FeeConfig {
  enabled: boolean;
  type: FeeType;
  /** SYP for FIXED, percent (e.g. 5 = 5%) for PERCENTAGE. */
  value: number;
}

export interface PlatformSettings {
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
  fees: { serviceFee: FeeConfig; tax: FeeConfig };
  booking: {
    holdMinutes: number;
    /** How long seats stay held for a customer who chose "pay at the cinema". */
    inCinemaHoldMinutes: number;
    maxSeatsPerBooking: number;
    bookingCutoffMinutes: number;
    defaultCleaningBufferMinutes: number;
    ticketPolicyEn: string;
    ticketPolicyAr: string;
  };
  security: { otpExpiryMinutes: number; otpMaxAttempts: number; otpResendCooldownSeconds: number };
  notifications: { reminderHoursBefore: number };
  backups: { retentionCount: number };
  /** SMTP for OTP/notification emails. smtpPass is stored AES-256-GCM encrypted. */
  communications: {
    smtpHost: string;
    smtpPort: number;
    smtpSecure: boolean;
    smtpUser: string;
    smtpPass: string;
    smtpFrom: string;
  };
  /** SMS gateway for OTP delivery. httpToken / twilioAuthToken are stored AES-256-GCM encrypted. */
  smsGateway: {
    provider: 'MOCK' | 'HTTP' | 'TWILIO';
    httpUrl: string;
    httpToken: string;
    sender: string;
    twilioAccountSid: string;
    twilioAuthToken: string;
    twilioFromNumber: string;
  };
}

/** Settings fields whose values are stored AES-256-GCM encrypted, never in plain text. */
export const SECRET_SETTINGS_FIELDS: Partial<Record<SettingsGroup, string[]>> = {
  communications: ['smtpPass'],
  smsGateway: ['httpToken', 'twilioAuthToken'],
};

export type SettingsGroup = keyof PlatformSettings;
export const CURRENCY = 'SYP' as const;

export const DEFAULT_SETTINGS: PlatformSettings = {
  cinema: {
    nameEn: 'Salamiyah Cinema',
    nameAr: 'سلمية سينما',
    logoUrl: null,
    addressEn: 'Main Street, Damascus, Syria',
    addressAr: 'الشارع الرئيسي، دمشق، سوريا',
    phone: '+963110000000',
    email: 'info@salamiyah.local',
    operatingHoursEn: 'Daily 12:00 – 24:00',
    operatingHoursAr: 'يومياً 12:00 – 24:00',
  },
  whatsapp: {
    enabled: true,
    number: '+963900000000',
    messageEn: 'Hello Salamiyah Cinema, I need help with my booking.',
    messageAr: 'مرحباً سلمية سينما، أحتاج إلى مساعدة بخصوص حجزي.',
  },
  fees: {
    serviceFee: { enabled: true, type: 'FIXED', value: 2000 },
    tax: { enabled: false, type: 'PERCENTAGE', value: 0 },
  },
  booking: {
    holdMinutes: 10,
    inCinemaHoldMinutes: 30,
    maxSeatsPerBooking: 10,
    bookingCutoffMinutes: 15,
    defaultCleaningBufferMinutes: 20,
    ticketPolicyEn:
      'Tickets are non-transferable. Online cancellations are not available — please visit the box office for any changes.',
    ticketPolicyAr: 'التذاكر غير قابلة للتحويل. لا يمكن الإلغاء عبر الإنترنت — يرجى مراجعة شباك التذاكر لأي تعديل.',
  },
  security: { otpExpiryMinutes: 10, otpMaxAttempts: 5, otpResendCooldownSeconds: 60 },
  notifications: { reminderHoursBefore: 24 },
  backups: { retentionCount: 10 },
  communications: { smtpHost: '', smtpPort: 587, smtpSecure: false, smtpUser: '', smtpPass: '', smtpFrom: 'Salamiyah Cinema <no-reply@salamiyah.local>' },
  smsGateway: { provider: 'MOCK', httpUrl: '', httpToken: '', sender: '', twilioAccountSid: '', twilioAuthToken: '', twilioFromNumber: '' },
};
