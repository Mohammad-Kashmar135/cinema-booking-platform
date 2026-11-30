import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { OtpChannel, OtpPurpose } from '@prisma/client';
import { APP_CONFIG, AppConfig } from '../../config/configuration';
import { AppError } from '../../common/errors/app-error';
import { hmacSha256, randomNumericCode, safeEqual } from '../../common/utils/crypto';
import { MailService } from '../../infrastructure/messaging/mail.service';
import { SmsService } from '../../infrastructure/messaging/sms.service';
import { PrismaService } from '../../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';

export interface OtpRequestResult {
  sent: boolean;
  channel: OtpChannel;
  expiresInSeconds: number;
  retryAfterSeconds: number;
  /** Only present in development when OTP_DEV_ECHO=true and no real provider is configured. */
  devCode?: string;
}

const PURPOSE_TEXT: Record<OtpPurpose, { en: string; ar: string }> = {
  VERIFY_EMAIL: { en: 'verify your email', ar: 'تأكيد بريدك الإلكتروني' },
  VERIFY_PHONE: { en: 'verify your phone number', ar: 'تأكيد رقم هاتفك' },
  LOGIN: { en: 'sign in', ar: 'تسجيل الدخول' },
  RESET_PASSWORD: { en: 'reset your password', ar: 'إعادة تعيين كلمة المرور' },
  DELETE_ACCOUNT: { en: 'confirm account deletion', ar: 'تأكيد حذف الحساب' },
};

/**
 * One-time codes: CSPRNG 6-digit codes, stored only as HMAC-SHA256 (keyed with OTP_SECRET and
 * bound to purpose + target), single-use, expiring, attempt-limited, with a resend cooldown.
 */
@Injectable()
export class OtpService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly mail: MailService,
    private readonly sms: SmsService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private hash(purpose: OtpPurpose, target: string, code: string): string {
    return hmacSha256(this.config.otp.secret, `${purpose}:${target}:${code}`);
  }

  async request(params: {
    target: string;
    channel: OtpChannel;
    purpose: OtpPurpose;
    userId?: string;
    lang?: 'ar' | 'en';
  }): Promise<OtpRequestResult> {
    const sec = await this.settings.get('security');
    const latest = await this.prisma.otpCode.findFirst({
      where: { target: params.target, purpose: params.purpose },
      orderBy: { createdAt: 'desc' },
    });
    if (latest) {
      const elapsed = (Date.now() - latest.createdAt.getTime()) / 1000;
      if (elapsed < sec.otpResendCooldownSeconds) {
        const retryAfterSeconds = Math.ceil(sec.otpResendCooldownSeconds - elapsed);
        throw new AppError(HttpStatus.TOO_MANY_REQUESTS, 'OTP_COOLDOWN', 'Please wait before requesting another code', {
          retryAfterSeconds,
        });
      }
    }

    const code = randomNumericCode(6);
    await this.prisma.$transaction([
      this.prisma.otpCode.updateMany({
        where: { target: params.target, purpose: params.purpose, consumedAt: null, invalidated: false },
        data: { invalidated: true },
      }),
      this.prisma.otpCode.create({
        data: {
          target: params.target,
          channel: params.channel,
          purpose: params.purpose,
          codeHash: this.hash(params.purpose, params.target, code),
          maxAttempts: sec.otpMaxAttempts,
          expiresAt: new Date(Date.now() + sec.otpExpiryMinutes * 60_000),
          userId: params.userId,
        },
      }),
    ]);

    const purpose = PURPOSE_TEXT[params.purpose];
    const cinema = await this.settings.get('cinema');
    const text =
      params.lang === 'en'
        ? `${cinema.nameEn}: your code to ${purpose.en} is ${code}. It expires in ${sec.otpExpiryMinutes} minutes.`
        : `${cinema.nameAr}: رمز ${purpose.ar} هو ${code}. صالح لمدة ${sec.otpExpiryMinutes} دقائق.`;
    const result =
      params.channel === 'EMAIL'
        ? await this.mail.send({ to: params.target, subject: `${cinema.nameEn} — ${code}`, html: `<p dir="auto">${text}</p>`, text })
        : await this.sms.send(params.target, text);

    await this.prisma.notificationDelivery.create({
      data: {
        type: 'OTP_CODE',
        channel: params.channel === 'EMAIL' ? 'EMAIL' : 'SMS',
        recipient: params.target,
        subject: params.purpose,
        status: result.delivered ? 'SENT' : 'FAILED',
        error: result.error,
        userId: params.userId,
      },
    });
    if (!result.delivered) {
      throw AppError.unavailable('OTP_DELIVERY_FAILED', 'Could not deliver the verification code');
    }

    return {
      sent: true,
      channel: params.channel,
      expiresInSeconds: sec.otpExpiryMinutes * 60,
      retryAfterSeconds: sec.otpResendCooldownSeconds,
      devCode: this.config.otp.devEcho && result.mock ? code : undefined,
    };
  }

  /** Verifies and consumes a code. Throws a localisable error on failure. */
  async verify(params: { target: string; purpose: OtpPurpose; code: string }): Promise<{ userId: string | null }> {
    const otp = await this.prisma.otpCode.findFirst({
      where: { target: params.target, purpose: params.purpose, consumedAt: null, invalidated: false },
      orderBy: { createdAt: 'desc' },
    });
    if (!otp) throw AppError.badRequest('OTP_INVALID', 'Invalid or expired code');
    if (otp.expiresAt < new Date()) throw AppError.badRequest('OTP_EXPIRED', 'The code has expired');
    if (otp.attempts >= otp.maxAttempts) {
      throw AppError.tooMany('OTP_LOCKED', 'Too many attempts; request a new code');
    }
    const matches = safeEqual(otp.codeHash, this.hash(params.purpose, params.target, params.code.trim()));
    if (!matches) {
      const updated = await this.prisma.otpCode.update({ where: { id: otp.id }, data: { attempts: { increment: 1 } } });
      throw AppError.badRequest('OTP_INVALID', 'Invalid or expired code', {
        remainingAttempts: Math.max(0, updated.maxAttempts - updated.attempts),
      });
    }
    // Single use: only one concurrent verification can consume the row.
    const consumed = await this.prisma.otpCode.updateMany({
      where: { id: otp.id, consumedAt: null },
      data: { consumedAt: new Date() },
    });
    if (consumed.count !== 1) throw AppError.badRequest('OTP_INVALID', 'Invalid or expired code');
    return { userId: otp.userId };
  }
}
