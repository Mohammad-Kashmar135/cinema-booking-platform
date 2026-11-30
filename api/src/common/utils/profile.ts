import type { Prisma } from '@prisma/client';
import { STAFF_ROLES } from '../constants/rbac';

export const userWithAccess = {
  roles: { include: { role: { include: { permissions: { include: { permission: true } } } } } },
  permissions: { include: { permission: true } },
} satisfies Prisma.UserInclude;

export type UserWithAccess = Prisma.UserGetPayload<{ include: typeof userWithAccess }>;

/** Public profile shape — never includes password hashes or provider identifiers. */
export function toProfile(u: UserWithAccess) {
  const roles = u.roles.map((r) => r.role.code);
  const permissions = new Set<string>();
  for (const r of u.roles) for (const p of r.role.permissions) permissions.add(p.permission.code);
  for (const p of u.permissions) permissions.add(p.permission.code);
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    phone: u.phone,
    avatarUrl: u.avatarUrl,
    preferredLanguage: u.preferredLanguage,
    preferredTheme: u.preferredTheme,
    emailVerified: Boolean(u.emailVerifiedAt),
    phoneVerified: Boolean(u.phoneVerifiedAt),
    hasPassword: Boolean(u.passwordHash),
    googleLinked: Boolean(u.googleId),
    status: u.status,
    roles,
    permissions: [...permissions].sort(),
    isStaff: roles.some((r) => (STAFF_ROLES as string[]).includes(r)),
    createdAt: u.createdAt,
  };
}

export type Profile = ReturnType<typeof toProfile>;
