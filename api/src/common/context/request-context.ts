import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { AuthUser } from '../types/auth-user';

export interface RequestContextStore {
  requestId: string;
  ip?: string;
  userAgent?: string;
  deviceId?: string;
  user?: AuthUser;
}

const storage = new AsyncLocalStorage<RequestContextStore>();

/** Ambient per-request data (actor, IP, device) used by audit logging and structured logs. */
export const RequestContext = {
  run<T>(store: RequestContextStore, fn: () => T): T {
    return storage.run(store, fn);
  },
  get(): RequestContextStore | undefined {
    return storage.getStore();
  },
  setUser(user: AuthUser): void {
    const store = storage.getStore();
    if (store) store.user = user;
  },
};

export function requestContextMiddleware(req: Request, res: Response, next: NextFunction): void {
  const header = req.headers['x-request-id'];
  const requestId = typeof header === 'string' && /^[\w-]{8,64}$/.test(header) ? header : randomUUID();
  res.setHeader('x-request-id', requestId);
  const device = req.headers['x-device-id'];
  storage.run(
    {
      requestId,
      ip: req.ip,
      userAgent: req.headers['user-agent']?.slice(0, 400),
      deviceId: typeof device === 'string' ? device.slice(0, 80) : undefined,
    },
    () => next(),
  );
}
