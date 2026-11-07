import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PERMISSIONS_KEY, ROLES_KEY, STAFF_KEY, SUPER_ADMIN_KEY } from '../../common/decorators/auth.decorators';
import { AppError } from '../../common/errors/app-error';
import type { AuthUser } from '../../common/types/auth-user';
import { PermissionsGuard } from './guards';

const user = (over: Partial<AuthUser> = {}): AuthUser => ({
  id: 'u',
  sessionId: 's',
  name: 'n',
  email: null,
  phone: null,
  roles: ['CUSTOMER'],
  permissions: [],
  isSuperAdmin: false,
  isStaff: false,
  preferredLanguage: 'en',
  emailVerified: true,
  phoneVerified: false,
  ...over,
});

function ctx(u: AuthUser | undefined): ExecutionContext {
  return {
    getHandler: () => () => undefined,
    getClass: () => class {},
    switchToHttp: () => ({ getRequest: () => ({ user: u }) }),
  } as unknown as ExecutionContext;
}

function guardWith(meta: Record<string, unknown>) {
  const reflector = { getAllAndOverride: (key: string) => meta[key] } as unknown as Reflector;
  return new PermissionsGuard(reflector);
}

describe('PermissionsGuard', () => {
  it('allows routes without authorization metadata', () => {
    expect(guardWith({}).canActivate(ctx(user()))).toBe(true);
  });

  it('requires every listed permission', () => {
    const g = guardWith({ [PERMISSIONS_KEY]: ['movies.manage', 'reports.view'] });
    expect(() => g.canActivate(ctx(user({ permissions: ['movies.manage'] })))).toThrow(AppError);
    expect(g.canActivate(ctx(user({ permissions: ['movies.manage', 'reports.view'] })))).toBe(true);
  });

  it('gives the Super Admin implicit access to everything, including Super-Admin-only routes', () => {
    const sa = user({ roles: ['SUPER_ADMIN'], isSuperAdmin: true, isStaff: true });
    expect(guardWith({ [SUPER_ADMIN_KEY]: true }).canActivate(ctx(sa))).toBe(true);
    expect(guardWith({ [PERMISSIONS_KEY]: ['backups.restore'] }).canActivate(ctx(sa))).toBe(true);
  });

  it('rejects staff on Super-Admin-only routes even with every permission', () => {
    const staff = user({ roles: ['STAFF_SCANNER'], isStaff: true, permissions: ['movies.manage', 'reports.view', 'tickets.scan'] });
    expect(() => guardWith({ [SUPER_ADMIN_KEY]: true }).canActivate(ctx(staff))).toThrow(/Super Admin/);
  });

  it('checks staff-only and role requirements', () => {
    expect(() => guardWith({ [STAFF_KEY]: true }).canActivate(ctx(user()))).toThrow(AppError);
    expect(guardWith({ [STAFF_KEY]: true }).canActivate(ctx(user({ isStaff: true, roles: ['STAFF_SCANNER'] })))).toBe(true);
    expect(() => guardWith({ [ROLES_KEY]: ['CUSTOMER'] }).canActivate(ctx(user({ isStaff: true, roles: ['STAFF_SCANNER'] })))).toThrow(AppError);
    expect(guardWith({ [ROLES_KEY]: ['STAFF_SCANNER'] }).canActivate(ctx(user({ isStaff: true, roles: ['STAFF_SCANNER'] })))).toBe(true);
  });

  it('rejects unauthenticated requests on protected routes', () => {
    expect(() => guardWith({ [PERMISSIONS_KEY]: ['tickets.scan'] }).canActivate(ctx(undefined))).toThrow(/Authentication/);
  });
});
