import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { PermissionCode, RoleCode } from '../constants/rbac';
import type { AuthUser } from '../types/auth-user';

export const IS_PUBLIC_KEY = 'auth:isPublic';
export const OPTIONAL_AUTH_KEY = 'auth:optional';
export const PERMISSIONS_KEY = 'auth:permissions';
export const ROLES_KEY = 'auth:roles';
export const SUPER_ADMIN_KEY = 'auth:superAdmin';
export const STAFF_KEY = 'auth:staff';
export const MAINTENANCE_EXEMPT_KEY = 'maintenance:exempt';

/** Route needs no authentication. */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
/** Route works anonymously but attaches the user when a valid token is present. */
export const OptionalAuth = () => SetMetadata(OPTIONAL_AUTH_KEY, true);
/** Caller needs ALL listed permissions (Super Admin implicitly has every permission). */
export const RequirePermissions = (...permissions: PermissionCode[]) => SetMetadata(PERMISSIONS_KEY, permissions);
/** Caller needs ANY of the listed roles. */
export const Roles = (...roles: RoleCode[]) => SetMetadata(ROLES_KEY, roles);
/** Restricted to the Super Admin role — financial configuration, staff and permission management. */
export const SuperAdminOnly = () => SetMetadata(SUPER_ADMIN_KEY, true);
/** Any staff member (super admin, admin, scanner, clerk). */
export const StaffOnly = () => SetMetadata(STAFF_KEY, true);
/** Route stays reachable while maintenance mode is active. */
export const MaintenanceExempt = () => SetMetadata(MAINTENANCE_EXEMPT_KEY, true);

export const CurrentUser = createParamDecorator((_data: unknown, ctx: ExecutionContext): AuthUser | undefined => {
  const req = ctx.switchToHttp().getRequest<{ user?: AuthUser }>();
  return req.user;
});
