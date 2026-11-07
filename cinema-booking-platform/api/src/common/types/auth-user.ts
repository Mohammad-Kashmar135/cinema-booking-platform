export interface AuthUser {
  id: string;
  sessionId: string;
  name: string;
  email: string | null;
  phone: string | null;
  roles: string[];
  permissions: string[];
  isSuperAdmin: boolean;
  isStaff: boolean;
  preferredLanguage: 'ar' | 'en';
  emailVerified: boolean;
  phoneVerified: boolean;
}
