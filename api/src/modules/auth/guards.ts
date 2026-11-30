import { CanActivate, ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';
import { APP_CONFIG, AppConfig } from '../../config/configuration';
import { RequestContext } from '../../common/context/request-context';
import {
  IS_PUBLIC_KEY,
  OPTIONAL_AUTH_KEY,
  PERMISSIONS_KEY,
  ROLES_KEY,
  STAFF_KEY,
  SUPER_ADMIN_KEY,
} from '../../common/decorators/auth.decorators';
import { AppError } from '../../common/errors/app-error';
import type { AuthUser } from '../../common/types/auth-user';
import { hasPermission, UserContextService } from './user-context.service';

export interface AccessTokenPayload {
  sub: string;
  sid: string;
  typ: 'access';
}

function bearer(req: Request): string | undefined {
  const header = req.headers.authorization;
  if (!header) return undefined;
  const [scheme, token] = header.split(' ');
  return scheme?.toLowerCase() === 'bearer' && token ? token : undefined;
}

/**
 * Global authentication guard: every route requires a valid access token unless marked
 * @Public() (anonymous) or @OptionalAuth() (anonymous allowed, user attached when present).
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    private readonly users: UserContextService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets);
    const optional = this.reflector.getAllAndOverride<boolean>(OPTIONAL_AUTH_KEY, targets);
    const req = context.switchToHttp().getRequest<Request & { user?: AuthUser }>();
    const token = bearer(req);

    if (isPublic && !optional) return true;
    if (!token) {
      if (isPublic || optional) return true;
      throw AppError.unauthorized('AUTH_REQUIRED', 'Authentication required');
    }
    try {
      const payload = await this.jwt.verifyAsync<AccessTokenPayload>(token, {
        secret: this.config.jwt.accessSecret,
        algorithms: ['HS256'],
      });
      if (payload.typ !== 'access') throw new Error('wrong token type');
      const user = await this.users.resolve(payload.sid, payload.sub);
      req.user = user;
      RequestContext.setUser(user);
      return true;
    } catch (err) {
      if (optional || isPublic) return true;
      if (err instanceof AppError) throw err;
      throw AppError.unauthorized('TOKEN_INVALID', 'Access token is invalid or expired');
    }
  }
}

/** Global authorization guard for roles, Super Admin restriction and granular permissions. */
@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const targets = [context.getHandler(), context.getClass()];
    const superOnly = this.reflector.getAllAndOverride<boolean>(SUPER_ADMIN_KEY, targets);
    const staffOnly = this.reflector.getAllAndOverride<boolean>(STAFF_KEY, targets);
    const roles = this.reflector.getAllAndOverride<string[]>(ROLES_KEY, targets);
    const permissions = this.reflector.getAllAndOverride<string[]>(PERMISSIONS_KEY, targets);
    if (!superOnly && !staffOnly && !roles?.length && !permissions?.length) return true;

    const user = context.switchToHttp().getRequest<{ user?: AuthUser }>().user;
    if (!user) throw AppError.unauthorized('AUTH_REQUIRED', 'Authentication required');
    if (user.isSuperAdmin) return true;

    if (superOnly) throw AppError.forbidden('SUPER_ADMIN_ONLY', 'Restricted to the Super Admin');
    if (staffOnly && !user.isStaff) throw AppError.forbidden('STAFF_ONLY', 'Restricted to staff');
    if (roles?.length && !roles.some((r) => user.roles.includes(r))) {
      throw AppError.forbidden('ROLE_REQUIRED', 'Insufficient role');
    }
    if (permissions?.length && !permissions.every((p) => hasPermission(user, p))) {
      throw AppError.forbidden('PERMISSION_DENIED', 'Insufficient permissions');
    }
    return true;
  }
}
