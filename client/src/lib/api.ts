/**
 * Minimal fetch client.
 * - Access token lives in memory only (never localStorage).
 * - The refresh token is an httpOnly SameSite=Strict cookie; refresh requires X-Requested-With.
 * - A 401 triggers one silent refresh + retry; concurrent requests share the same refresh.
 */
export const API_BASE = `${(import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '')}/api`;

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

let accessToken: string | null = null;
let refreshing: Promise<boolean> | null = null;
const listeners = new Set<(token: string | null) => void>();

// Non-sensitive "has a session" flag (never a token). Lets anonymous visitors skip the
// refresh probe on every page load. If storage is unavailable we fall back to probing.
const SESSION_HINT = 'cb.session';
function hasSessionHint(): boolean {
  try {
    return localStorage.getItem(SESSION_HINT) === '1';
  } catch {
    return true;
  }
}
function setSessionHint(on: boolean) {
  try {
    if (on) localStorage.setItem(SESSION_HINT, '1');
    else localStorage.removeItem(SESSION_HINT);
  } catch {
    /* storage unavailable */
  }
}

export const tokenStore = {
  get: () => accessToken,
  set(token: string | null) {
    accessToken = token;
    setSessionHint(token !== null);
    listeners.forEach((l) => l(token));
  },
  subscribe(fn: (token: string | null) => void) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};

export function deviceId(): string {
  try {
    let id = localStorage.getItem('cb.device');
    if (!id) {
      id = `web-${crypto.randomUUID().slice(0, 12)}`;
      localStorage.setItem('cb.device', id);
    }
    return id;
  } catch {
    return 'web-unknown';
  }
}

async function parse(res: Response): Promise<unknown> {
  const type = res.headers.get('content-type') ?? '';
  if (type.includes('application/json')) return res.json();
  return res.text();
}

export async function refreshSession(): Promise<boolean> {
  if (!hasSessionHint()) return false;
  if (!refreshing) {
    refreshing = (async () => {
      try {
        const res = await fetch(`${API_BASE}/auth/refresh`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'X-Requested-With': 'XMLHttpRequest' },
        });
        if (!res.ok) {
          tokenStore.set(null);
          return false;
        }
        const body = (await res.json()) as { accessToken: string };
        tokenStore.set(body.accessToken);
        return true;
      } catch {
        return false;
      } finally {
        setTimeout(() => (refreshing = null), 0);
      }
    })();
  }
  return refreshing;
}

type Body = Record<string, unknown> | unknown[] | FormData | undefined;

export async function request<T>(method: string, path: string, body?: Body, opts: { retry?: boolean; signal?: AbortSignal } = {}): Promise<T> {
  const headers: Record<string, string> = { 'X-Device-Id': deviceId(), 'Accept-Language': document.documentElement.lang || 'ar' };
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  let payload: BodyInit | undefined;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(`${API_BASE}${path}`, { method, headers, body: payload, credentials: 'include', signal: opts.signal });
  if (res.status === 401 && opts.retry !== false && !path.startsWith('/auth/login') && !path.startsWith('/auth/refresh')) {
    const ok = await refreshSession();
    if (ok) return request<T>(method, path, body, { ...opts, retry: false });
  }
  const data = await parse(res);
  if (!res.ok) {
    const e = (typeof data === 'object' && data) as { code?: string; message?: string | string[]; details?: Record<string, unknown> };
    const message = Array.isArray(e?.message) ? e.message.join('\n') : (e?.message ?? res.statusText);
    if (e?.code === 'MAINTENANCE_MODE') window.dispatchEvent(new CustomEvent('cb:maintenance', { detail: e.details }));
    throw new ApiError(res.status, e?.code ?? 'ERROR', message, e?.details);
  }
  return data as T;
}

export const api = {
  get: <T>(path: string, signal?: AbortSignal) => request<T>('GET', path, undefined, { signal }),
  post: <T>(path: string, body?: Body) => request<T>('POST', path, body ?? {}),
  patch: <T>(path: string, body?: Body) => request<T>('PATCH', path, body ?? {}),
  put: <T>(path: string, body?: Body) => request<T>('PUT', path, body ?? {}),
  del: <T>(path: string) => request<T>('DELETE', path),
};

/** Downloads an authenticated file (PDF tickets, report exports, backups). */
export async function download(path: string, fallbackName: string): Promise<void> {
  const go = () => fetch(`${API_BASE}${path}`, { headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {}, credentials: 'include' });
  let res = await go();
  if (res.status === 401 && (await refreshSession())) res = await go();
  if (!res.ok) {
    const data = (await parse(res)) as { code?: string; message?: string };
    throw new ApiError(res.status, data?.code ?? 'ERROR', data?.message ?? res.statusText);
  }
  const blob = await res.blob();
  const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? fallbackName;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** Fetches a PDF and opens it in a new tab for the browser's native viewer (print icon included) — for counter staff printing a ticket on demand, rather than saving a file. */
export async function openForPrint(path: string): Promise<void> {
  const go = () => fetch(`${API_BASE}${path}`, { headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {}, credentials: 'include' });
  let res = await go();
  if (res.status === 401 && (await refreshSession())) res = await go();
  if (!res.ok) {
    const data = (await parse(res)) as { code?: string; message?: string };
    throw new ApiError(res.status, data?.code ?? 'ERROR', data?.message ?? res.statusText);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  window.open(url, '_blank');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function qs(params: Record<string, string | number | boolean | undefined | null>): string {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') s.set(k, String(v));
  const out = s.toString();
  return out ? `?${out}` : '';
}

/** Resolves media URLs returned by the API (relative /uploads paths) against the API origin. */
export function mediaUrl(url?: string | null): string | undefined {
  if (!url) return undefined;
  if (/^https?:\/\//.test(url)) return url;
  return `${(import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '')}${url}`;
}
