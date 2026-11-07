import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, refreshSession, tokenStore } from '../lib/api';
import type { Profile } from '../lib/types';
import { setLanguage, type Lang } from '../i18n';

interface AuthResponse {
  accessToken: string;
  user: Profile;
  verification?: { sent: boolean; channel: string; devCode?: string };
}

interface AuthState {
  user: Profile | null;
  ready: boolean;
  login: (identifier: string, password: string) => Promise<Profile>;
  acceptSession: (res: AuthResponse) => Profile;
  logout: () => Promise<void>;
  reload: () => Promise<void>;
  setUser: (u: Profile) => void;
  can: (permission: string) => boolean;
  isSuperAdmin: boolean;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<Profile | null>(null);
  const [ready, setReady] = useState(false);

  const reload = useCallback(async () => {
    try {
      setUser(await api.get<Profile>('/auth/me'));
    } catch {
      setUser(null);
    }
  }, []);

  useEffect(() => {
    // Restore the session from the httpOnly refresh cookie.
    void (async () => {
      if (await refreshSession()) await reload();
      setReady(true);
    })();
    const unsubscribe = tokenStore.subscribe((t) => {
      if (!t) setUser(null);
    });
    return () => {
      unsubscribe();
    };
  }, [reload]);

  const acceptSession = useCallback((res: AuthResponse) => {
    tokenStore.set(res.accessToken);
    setUser(res.user);
    if (res.user.preferredLanguage) setLanguage(res.user.preferredLanguage as Lang);
    return res.user;
  }, []);

  const login = useCallback(
    async (identifier: string, password: string) => acceptSession(await api.post<AuthResponse>('/auth/login', { identifier, password })),
    [acceptSession],
  );

  const logout = useCallback(async () => {
    try {
      await api.post('/auth/logout');
    } finally {
      tokenStore.set(null);
      setUser(null);
    }
  }, []);

  const value = useMemo<AuthState>(() => {
    const isSuperAdmin = Boolean(user?.roles.includes('SUPER_ADMIN'));
    return {
      user,
      ready,
      login,
      acceptSession,
      logout,
      reload,
      setUser,
      isSuperAdmin,
      can: (p: string) => isSuperAdmin || Boolean(user?.permissions.includes(p)),
    };
  }, [user, ready, login, acceptSession, logout, reload]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth outside AuthProvider');
  return ctx;
}

export type { AuthResponse };
