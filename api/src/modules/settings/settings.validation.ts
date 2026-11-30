import { AppError } from '../../common/errors/app-error';
import type { FeeConfig, PlatformSettings, SettingsGroup } from './settings.defaults';

const fail = (field: string, message: string) => {
  throw AppError.badRequest('INVALID_SETTING', `${field}: ${message}`, { field });
};
const intIn = (field: string, v: unknown, min: number, max: number) => {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) fail(field, `must be an integer between ${min} and ${max}`);
};
const str = (field: string, v: unknown, max = 2000, allowEmpty = true) => {
  if (typeof v !== 'string' || v.length > max || (!allowEmpty && !v.trim())) fail(field, `must be a string up to ${max} chars`);
};
const fee = (field: string, f: FeeConfig) => {
  if (typeof f !== 'object' || f === null) fail(field, 'invalid fee');
  if (typeof f.enabled !== 'boolean') fail(`${field}.enabled`, 'must be boolean');
  if (f.type !== 'FIXED' && f.type !== 'PERCENTAGE') fail(`${field}.type`, 'must be FIXED or PERCENTAGE');
  if (typeof f.value !== 'number' || f.value < 0) fail(`${field}.value`, 'must be a non-negative number');
  if (f.type === 'PERCENTAGE' && f.value > 100) fail(`${field}.value`, 'percentage cannot exceed 100');
  if (f.type === 'FIXED' && !Number.isInteger(f.value)) fail(`${field}.value`, 'fixed amounts are whole SYP');
};

/** Strict validation per settings group (settings are stored as JSON). */
export function validateSettingsGroup(group: SettingsGroup, value: PlatformSettings[SettingsGroup]): void {
  const v = value as unknown as Record<string, unknown>;
  switch (group) {
    case 'cinema':
      for (const k of ['nameEn', 'nameAr']) str(`cinema.${k}`, v[k], 120, false);
      for (const k of ['addressEn', 'addressAr', 'operatingHoursEn', 'operatingHoursAr']) str(`cinema.${k}`, v[k], 400);
      str('cinema.phone', v.phone, 30);
      str('cinema.email', v.email, 254);
      if (v.logoUrl !== null && v.logoUrl !== undefined) str('cinema.logoUrl', v.logoUrl, 1000);
      break;
    case 'whatsapp':
      if (typeof v.enabled !== 'boolean') fail('whatsapp.enabled', 'must be boolean');
      if (typeof v.number !== 'string' || !/^\+?\d{8,15}$/.test(v.number)) fail('whatsapp.number', 'must be an international phone number');
      str('whatsapp.messageEn', v.messageEn, 500);
      str('whatsapp.messageAr', v.messageAr, 500);
      break;
    case 'fees':
      fee('fees.serviceFee', v.serviceFee as FeeConfig);
      fee('fees.tax', v.tax as FeeConfig);
      break;
    case 'booking':
      intIn('booking.holdMinutes', v.holdMinutes, 1, 60);
      intIn('booking.inCinemaHoldMinutes', v.inCinemaHoldMinutes, 5, 240);
      intIn('booking.maxSeatsPerBooking', v.maxSeatsPerBooking, 1, 50);
      intIn('booking.bookingCutoffMinutes', v.bookingCutoffMinutes, 0, 240);
      intIn('booking.defaultCleaningBufferMinutes', v.defaultCleaningBufferMinutes, 0, 120);
      str('booking.ticketPolicyEn', v.ticketPolicyEn, 4000);
      str('booking.ticketPolicyAr', v.ticketPolicyAr, 4000);
      break;
    case 'security':
      intIn('security.otpExpiryMinutes', v.otpExpiryMinutes, 1, 60);
      intIn('security.otpMaxAttempts', v.otpMaxAttempts, 1, 10);
      intIn('security.otpResendCooldownSeconds', v.otpResendCooldownSeconds, 10, 3600);
      break;
    case 'notifications':
      intIn('notifications.reminderHoursBefore', v.reminderHoursBefore, 1, 168);
      break;
    case 'backups':
      intIn('backups.retentionCount', v.retentionCount, 1, 100);
      break;
    case 'communications':
      str('communications.smtpHost', v.smtpHost, 255);
      intIn('communications.smtpPort', v.smtpPort, 1, 65535);
      if (typeof v.smtpSecure !== 'boolean') fail('communications.smtpSecure', 'must be boolean');
      str('communications.smtpUser', v.smtpUser, 255);
      str('communications.smtpPass', v.smtpPass, 1000);
      str('communications.smtpFrom', v.smtpFrom, 255);
      break;
    case 'smsGateway':
      if (!['MOCK', 'HTTP', 'TWILIO'].includes(v.provider as string)) fail('smsGateway.provider', 'must be MOCK, HTTP or TWILIO');
      str('smsGateway.httpUrl', v.httpUrl, 500);
      str('smsGateway.httpToken', v.httpToken, 1000);
      str('smsGateway.sender', v.sender, 30);
      str('smsGateway.twilioAccountSid', v.twilioAccountSid, 100);
      str('smsGateway.twilioAuthToken', v.twilioAuthToken, 1000);
      str('smsGateway.twilioFromNumber', v.twilioFromNumber, 30);
      break;
  }
}
