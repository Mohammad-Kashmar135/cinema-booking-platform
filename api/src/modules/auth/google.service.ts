import { Inject, Injectable } from '@nestjs/common';
import { OAuth2Client } from 'google-auth-library';
import { APP_CONFIG, AppConfig } from '../../config/configuration';
import { AppError } from '../../common/errors/app-error';

export interface GoogleIdentity {
  googleId: string;
  email: string | null;
  emailVerified: boolean;
  name: string;
  picture?: string;
}

/**
 * Verifies Google Identity Services ID tokens server-side (signature, audience, expiry).
 * The client obtains the ID token with the GIS button; no client secret is needed.
 */
@Injectable()
export class GoogleAuthService {
  private readonly client?: OAuth2Client;

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {
    if (config.google.clientId) this.client = new OAuth2Client(config.google.clientId);
  }

  get enabled(): boolean {
    return Boolean(this.client);
  }

  async verify(idToken: string): Promise<GoogleIdentity> {
    if (!this.client) throw AppError.unavailable('GOOGLE_NOT_CONFIGURED', 'Google sign-in is not configured');
    try {
      const ticket = await this.client.verifyIdToken({ idToken, audience: this.config.google.clientId });
      const p = ticket.getPayload();
      if (!p?.sub) throw new Error('missing subject');
      return {
        googleId: p.sub,
        email: p.email?.toLowerCase() ?? null,
        emailVerified: Boolean(p.email_verified),
        name: p.name ?? p.email ?? 'Google user',
        picture: p.picture,
      };
    } catch {
      throw AppError.unauthorized('GOOGLE_TOKEN_INVALID', 'Google token could not be verified');
    }
  }
}
