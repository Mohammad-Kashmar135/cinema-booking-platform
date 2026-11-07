/**
 * The platform has exactly three roles:
 *  - SUPER_ADMIN   full, unrestricted access (implicit — never needs individual permissions)
 *  - STAFF_SCANNER box-office staff: scans tickets, sells and confirms walk-in/cash bookings, views bookings
 *  - CUSTOMER      browses, selects seats, books and pays
 */
export const ROLES = {
  SUPER_ADMIN: 'SUPER_ADMIN',
  STAFF_SCANNER: 'STAFF_SCANNER',
  CUSTOMER: 'CUSTOMER',
} as const;
export type RoleCode = (typeof ROLES)[keyof typeof ROLES];

export const STAFF_ROLES: RoleCode[] = [ROLES.SUPER_ADMIN, ROLES.STAFF_SCANNER];

export const ROLE_DEFINITIONS: { code: RoleCode; nameEn: string; nameAr: string }[] = [
  { code: ROLES.SUPER_ADMIN, nameEn: 'Super Admin', nameAr: 'المدير العام' },
  { code: ROLES.STAFF_SCANNER, nameEn: 'Staff — Scanner & Box Office', nameAr: 'موظف — ماسح التذاكر وشباك التذاكر' },
  { code: ROLES.CUSTOMER, nameEn: 'Customer', nameAr: 'عميل' },
];

/**
 * Granular permission catalogue. The Super Admin holds every permission implicitly;
 * the STAFF_SCANNER role carries an editable default set (see ROLE_DEFAULT_PERMISSIONS).
 */
export const PERMISSIONS = {
  MOVIES_MANAGE: 'movies.manage',
  GENRES_MANAGE: 'genres.manage',
  HALLS_MANAGE: 'halls.manage',
  SHOWTIMES_MANAGE: 'showtimes.manage',
  SHOWTIMES_CANCEL: 'showtimes.cancel',
  PRICING_MANAGE: 'pricing.manage',
  DISCOUNTS_MANAGE: 'discounts.manage',
  PROMO_CODES_MANAGE: 'promo_codes.manage',
  BANNERS_MANAGE: 'banners.manage',
  BOOKINGS_VIEW: 'bookings.view',
  BOOKINGS_MANAGE: 'bookings.manage',
  BOOKINGS_CANCEL: 'bookings.cancel',
  BOX_OFFICE_SELL: 'box_office.sell',
  TICKETS_SCAN: 'tickets.scan',
  CUSTOMERS_VIEW: 'customers.view',
  CUSTOMERS_MANAGE: 'customers.manage',
  PAYMENTS_VIEW: 'payments.view',
  REFUNDS_MANAGE: 'refunds.manage',
  WALLET_MANAGE: 'wallet.manage',
  SUPPORT_MANAGE: 'support.manage',
  REPORTS_VIEW: 'reports.view',
  AUDIT_VIEW: 'audit.view',
  BACKUPS_MANAGE: 'backups.manage',
  BACKUPS_RESTORE: 'backups.restore',
} as const;
export type PermissionCode = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];

export const PERMISSION_DEFINITIONS: {
  code: PermissionCode;
  group: string;
  descriptionEn: string;
  descriptionAr: string;
}[] = [
  { code: 'movies.manage', group: 'catalogue', descriptionEn: 'Create, edit and publish movies and media', descriptionAr: 'إنشاء الأفلام والوسائط وتعديلها ونشرها' },
  { code: 'genres.manage', group: 'catalogue', descriptionEn: 'Manage genres', descriptionAr: 'إدارة التصنيفات' },
  { code: 'halls.manage', group: 'venue', descriptionEn: 'Manage halls, seats and seat blocking', descriptionAr: 'إدارة القاعات والمقاعد وحجب المقاعد' },
  { code: 'showtimes.manage', group: 'venue', descriptionEn: 'Create and edit showtimes', descriptionAr: 'إنشاء العروض وتعديلها' },
  { code: 'showtimes.cancel', group: 'venue', descriptionEn: 'Cancel showtimes with refunds or wallet credit', descriptionAr: 'إلغاء العروض مع الاسترداد أو رصيد المحفظة' },
  { code: 'pricing.manage', group: 'commerce', descriptionEn: 'Manage seat pricing rules and screening formats', descriptionAr: 'إدارة قواعد التسعير وصيغ العرض' },
  { code: 'discounts.manage', group: 'commerce', descriptionEn: 'Manage movie discounts', descriptionAr: 'إدارة خصومات الأفلام' },
  { code: 'promo_codes.manage', group: 'commerce', descriptionEn: 'Manage promo codes', descriptionAr: 'إدارة رموز الخصم' },
  { code: 'banners.manage', group: 'catalogue', descriptionEn: 'Manage homepage banners', descriptionAr: 'إدارة لافتات الصفحة الرئيسية' },
  { code: 'bookings.view', group: 'operations', descriptionEn: 'Search and view bookings', descriptionAr: 'البحث في الحجوزات وعرضها' },
  { code: 'bookings.manage', group: 'operations', descriptionEn: 'Correct bookings and resend tickets', descriptionAr: 'تصحيح الحجوزات وإعادة إرسال التذاكر' },
  { code: 'bookings.cancel', group: 'operations', descriptionEn: 'Cancel bookings at the box office', descriptionAr: 'إلغاء الحجوزات في شباك التذاكر' },
  { code: 'box_office.sell', group: 'operations', descriptionEn: 'Create walk-in box office bookings', descriptionAr: 'إنشاء حجوزات الشباك المباشرة' },
  { code: 'tickets.scan', group: 'operations', descriptionEn: 'Scan and validate tickets', descriptionAr: 'مسح التذاكر والتحقق منها' },
  { code: 'customers.view', group: 'customers', descriptionEn: 'View customer accounts', descriptionAr: 'عرض حسابات العملاء' },
  { code: 'customers.manage', group: 'customers', descriptionEn: 'Disable, enable and ban customers', descriptionAr: 'تعطيل العملاء وتفعيلهم وحظرهم' },
  { code: 'payments.view', group: 'finance', descriptionEn: 'View payment records', descriptionAr: 'عرض سجلات الدفع' },
  { code: 'refunds.manage', group: 'finance', descriptionEn: 'Issue refunds', descriptionAr: 'إصدار المبالغ المستردة' },
  { code: 'wallet.manage', group: 'finance', descriptionEn: 'Adjust customer wallets', descriptionAr: 'تعديل محافظ العملاء' },
  { code: 'support.manage', group: 'customers', descriptionEn: 'Handle customer support tickets', descriptionAr: 'معالجة تذاكر دعم العملاء' },
  { code: 'reports.view', group: 'finance', descriptionEn: 'View and export reports', descriptionAr: 'عرض التقارير وتصديرها' },
  { code: 'audit.view', group: 'platform', descriptionEn: 'View audit logs', descriptionAr: 'عرض سجلات التدقيق' },
  { code: 'backups.manage', group: 'platform', descriptionEn: 'Create and list database backups', descriptionAr: 'إنشاء النسخ الاحتياطية وعرضها' },
  { code: 'backups.restore', group: 'platform', descriptionEn: 'Restore database backups', descriptionAr: 'استعادة النسخ الاحتياطية' },
];

/** Default operational permissions attached to the staff role. */
export const ROLE_DEFAULT_PERMISSIONS: Partial<Record<RoleCode, PermissionCode[]>> = {
  STAFF_SCANNER: ['tickets.scan', 'box_office.sell', 'bookings.view', 'bookings.cancel'],
};
