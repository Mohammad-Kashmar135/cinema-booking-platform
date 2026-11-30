import { Injectable } from '@nestjs/common';
import { ROLES, STAFF_ROLES } from '../../common/constants/rbac';
import { AppError } from '../../common/errors/app-error';
import type { AuthUser } from '../../common/types/auth-user';
import { PrismaService } from '../../prisma/prisma.service';

/**
 * Resolves the effective identity (roles + permissions) for an authenticated session.
 * Loaded from the database on every request so that bans, permission revocations and
 * session invalidations take effect immediately.
 */
@Injectable()
export class UserContextService {
  constructor(private readonly prisma: PrismaService) {}

  async resolve(sessionId: string, userId: string): Promise<AuthUser> {
    const session = await this.prisma.session.findUnique({
      where: { id: sessionId },
      include: {
        user: {
          include: {
            roles: { include: { role: { include: { permissions: { include: { permission: true } } } } } },
            permissions: { include: { permission: true } },
          },
        },
      },
    });
    if (!session || session.userId !== userId || session.revokedAt || session.expiresAt < new Date()) {
      throw AppError.unauthorized('SESSION_INVALID', 'Session is no longer valid');
    }
    const u = session.user;
    if (u.status !== 'ACTIVE') {
      throw AppError.forbidden(u.status === 'BANNED' ? 'ACCOUNT_BANNED' : 'ACCOUNT_DISABLED', 'Account is not active');
    }
    const roles = u.roles.map((r) => r.role.code);
    const permissions = new Set<string>();
    for (const r of u.roles) for (const p of r.role.permissions) permissions.add(p.permission.code);
    for (const p of u.permissions) permissions.add(p.permission.code);
    return {
      id: u.id,
      sessionId: session.id,
      name: u.name,
      email: u.email,
      phone: u.phone,
      roles,
      permissions: [...permissions],
      isSuperAdmin: roles.includes(ROLES.SUPER_ADMIN),
      isStaff: roles.some((r) => (STAFF_ROLES as string[]).includes(r)),
      preferredLanguage: u.preferredLanguage,
      emailVerified: Boolean(u.emailVerifiedAt),
      phoneVerified: Boolean(u.phoneVerifiedAt),
    };
  }
}

/** Pure permission check, shared by the guard and services. */
export function hasPermission(user: Pick<AuthUser, 'isSuperAdmin' | 'permissions'>, permission: string): boolean {
  return user.isSuperAdmin || user.permissions.includes(permission);
}
