import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { APP_CONFIG, AppConfig } from '../../config/configuration';
import { CurrentUser, MaintenanceExempt, Public } from '../../common/decorators/auth.decorators';
import { AppError } from '../../common/errors/app-error';
import type { AuthUser } from '../../common/types/auth-user';
import {
  ChangePasswordDto,
  GoogleLoginDto,
  LoginDto,
  OtpLoginDto,
  OtpRequestDto,
  RefreshDto,
  RegisterDto,
  ResetPasswordDto,
  VerifyConfirmDto,
  VerifyRequestDto,
} from './auth.dto';
import { AuthService } from './auth.service';
import { GoogleAuthService } from './google.service';
import type { IssuedTokens } from './token.service';

const AUTH_LIMIT = Number(process.env.THROTTLE_AUTH_LIMIT ?? 10);
const OTP_LIMIT = Number(process.env.THROTTLE_OTP_LIMIT ?? 5);
// Refresh runs on every full page load (session restore) and is not guessable (256-bit token
// with reuse detection), so it gets a looser limit than credential endpoints: several box-office
// devices or mobile customers behind one NAT address must not be logged out by a 429.
const REFRESH_LIMIT = Number(process.env.THROTTLE_REFRESH_LIMIT ?? 60);
const STRICT = { default: { limit: AUTH_LIMIT, ttl: 60_000 } };
const OTP_STRICT = { default: { limit: OTP_LIMIT, ttl: 60_000 } };
const REFRESH_THROTTLE = { default: { limit: REFRESH_LIMIT, ttl: 60_000 } };
export const REFRESH_COOKIE = 'cb_rt';

@ApiTags('auth')
@MaintenanceExempt()
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly google: GoogleAuthService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /**
   * Browsers receive the refresh token only as an httpOnly, SameSite=Strict cookie scoped to the
   * auth routes. Native/test clients opt-in to receive it in the body with `X-Auth-Mode: token`.
   */
  private respond(req: Request, res: Response, data: { tokens: IssuedTokens; user: unknown; [k: string]: unknown }) {
    const { tokens, ...rest } = data;
    res.cookie(REFRESH_COOKIE, tokens.refreshToken, {
      httpOnly: true,
      secure: this.config.env === 'production',
      sameSite: 'strict',
      path: `/${this.config.apiPrefix}/auth`,
      expires: tokens.refreshTokenExpiresAt,
    });
    const tokenMode = req.headers['x-auth-mode'] === 'token';
    return {
      ...rest,
      accessToken: tokens.accessToken,
      accessTokenExpiresIn: tokens.accessTokenExpiresIn,
      ...(tokenMode ? { refreshToken: tokens.refreshToken } : {}),
    };
  }

  @Public()
  @Get('providers')
  @ApiOperation({ summary: 'Which sign-in providers are enabled' })
  providers() {
    return { google: this.google.enabled, googleClientId: this.config.google.clientId ?? null };
  }

  @Public()
  @Throttle(STRICT)
  @Post('register')
  @ApiOperation({ summary: 'Register with email and/or phone + password; sends a verification OTP' })
  async register(@Body() dto: RegisterDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return this.respond(req, res, await this.auth.register(dto));
  }

  @Public()
  @Throttle(STRICT)
  @HttpCode(200)
  @Post('login')
  @ApiOperation({ summary: 'Login with email or phone + password' })
  async login(@Body() dto: LoginDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return this.respond(req, res, await this.auth.login(dto));
  }

  @Public()
  @Throttle(OTP_STRICT)
  @HttpCode(200)
  @Post('otp/request')
  @ApiOperation({ summary: 'Request a passwordless-login or password-reset code' })
  requestOtp(@Body() dto: OtpRequestDto) {
    return this.auth.requestOtp(dto.identifier, dto.purpose, dto.lang);
  }

  @Public()
  @Throttle(OTP_STRICT)
  @HttpCode(200)
  @Post('otp/login')
  @ApiOperation({ summary: 'Passwordless login with a one-time code' })
  async otpLogin(@Body() dto: OtpLoginDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return this.respond(req, res, await this.auth.otpLogin(dto.identifier, dto.code));
  }

  @Public()
  @Throttle(OTP_STRICT)
  @HttpCode(200)
  @Post('password/reset')
  @ApiOperation({ summary: 'Reset password with a one-time code (revokes all sessions)' })
  resetPassword(@Body() dto: ResetPasswordDto) {
    return this.auth.resetPassword(dto);
  }

  @Public()
  @Throttle(STRICT)
  @HttpCode(200)
  @Post('google')
  @ApiOperation({ summary: 'Sign in / sign up with a Google ID token' })
  async googleLogin(@Body() dto: GoogleLoginDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return this.respond(req, res, await this.auth.googleLogin(dto.idToken));
  }

  @Public()
  @Throttle(REFRESH_THROTTLE)
  @HttpCode(200)
  @Post('refresh')
  @ApiHeader({ name: 'X-Requested-With', required: false, description: 'Required when using the refresh cookie (CSRF guard)' })
  @ApiOperation({ summary: 'Rotate the refresh token and obtain a new access token' })
  async refresh(@Body() dto: RefreshDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    let token = dto.refreshToken;
    if (!token) {
      // Cookie-based refresh requires a custom header, which cross-site forms cannot send (CSRF defence).
      if (req.headers['x-requested-with'] !== 'XMLHttpRequest') throw AppError.forbidden('CSRF_CHECK_FAILED', 'Missing X-Requested-With header');
      token = (req.cookies as Record<string, string> | undefined)?.[REFRESH_COOKIE];
    }
    if (!token) throw AppError.unauthorized('REFRESH_INVALID', 'Missing refresh token');
    return this.respond(req, res, await this.auth.refresh(token));
  }

  @ApiBearerAuth()
  @HttpCode(200)
  @Post('logout')
  @ApiOperation({ summary: 'Revoke the current session' })
  async logout(@CurrentUser() user: AuthUser, @Res({ passthrough: true }) res: Response) {
    res.clearCookie(REFRESH_COOKIE, { path: `/${this.config.apiPrefix}/auth` });
    return this.auth.logout(user);
  }

  @ApiBearerAuth()
  @HttpCode(200)
  @Post('logout-all')
  @ApiOperation({ summary: 'Revoke every session of the current user' })
  async logoutAll(@CurrentUser() user: AuthUser, @Res({ passthrough: true }) res: Response) {
    res.clearCookie(REFRESH_COOKIE, { path: `/${this.config.apiPrefix}/auth` });
    return this.auth.logoutAll(user);
  }

  @ApiBearerAuth()
  @Get('me')
  @ApiOperation({ summary: 'Current user profile, roles and effective permissions' })
  me(@CurrentUser() user: AuthUser) {
    return this.auth.me(user.id);
  }

  @ApiBearerAuth()
  @Get('sessions')
  sessions(@CurrentUser() user: AuthUser) {
    return this.auth.sessions(user);
  }

  @ApiBearerAuth()
  @Throttle(OTP_STRICT)
  @HttpCode(200)
  @Post('verify/request')
  @ApiOperation({ summary: 'Send an email or SMS verification code' })
  verifyRequest(@CurrentUser() user: AuthUser, @Body() dto: VerifyRequestDto) {
    return this.auth.requestVerification(user, dto.channel);
  }

  @ApiBearerAuth()
  @Throttle(OTP_STRICT)
  @HttpCode(200)
  @Post('verify/confirm')
  verifyConfirm(@CurrentUser() user: AuthUser, @Body() dto: VerifyConfirmDto) {
    return this.auth.confirmVerification(user, dto.channel, dto.code);
  }

  @ApiBearerAuth()
  @Throttle(STRICT)
  @HttpCode(200)
  @Post('password/change')
  changePassword(@CurrentUser() user: AuthUser, @Body() dto: ChangePasswordDto) {
    return this.auth.changePassword(user, dto);
  }

  @ApiBearerAuth()
  @HttpCode(200)
  @Post('google/link')
  @ApiOperation({ summary: 'Link a Google account to the current user' })
  linkGoogle(@CurrentUser() user: AuthUser, @Body() dto: GoogleLoginDto) {
    return this.auth.linkGoogle(user, dto.idToken);
  }
}
