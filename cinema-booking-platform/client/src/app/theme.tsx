import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { api } from '../lib/api';
import { useAuth } from './auth';

export type Theme = 'dark' | 'light';
const STORAGE_KEY = 'cb.theme';

function systemTheme(): Theme {
  try {
    return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

export function initialTheme(): Theme {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'dark' || saved === 'light') return saved;
  } catch {
    /* storage unavailable */
  }
  return systemTheme();
}

const THEME_COLOR: Record<Theme, string> = { dark: '#0a0608', light: '#fdf6ec' };

/** Applies the theme to the document and remembers it for the next visit (this browser only). */
export function applyTheme(theme: Theme) {
  document.documentElement.setAttribute('data-theme', theme);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLOR[theme]);
  document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', theme);
  try {
    localStorage.setItem(STORAGE_KEY, theme);
  } catch {
    /* ignore */
  }
}

applyTheme(initialTheme());

export interface ThemeContextValue {
  theme: Theme;
  toggleTheme: () => void;
}

export const ThemeContext = createContext<ThemeContextValue | null>(null);

/** Current theme and a toggler; also syncs the choice to the signed-in user's profile. */
export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used within ThemeProvider');
  return ctx;
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [theme, setTheme] = useState<Theme>(() => initialTheme());
  const syncedFor = useRef<string | null>(null);

  // On login / session restore, a saved profile preference overrides the local/browser choice (once per user).
  useEffect(() => {
    if (user?.preferredTheme && syncedFor.current !== user.id) {
      syncedFor.current = user.id;
      if (user.preferredTheme !== theme) {
        applyTheme(user.preferredTheme);
        setTheme(user.preferredTheme);
      }
    }
    if (!user) syncedFor.current = null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next: Theme = prev === 'dark' ? 'light' : 'dark';
      applyTheme(next);
      if (user) void api.patch('/users/me', { preferredTheme: next }).catch(() => undefined);
      return next;
    });
  }, [user]);

  return <ThemeContext.Provider value={{ theme, toggleTheme }}>{children}</ThemeContext.Provider>;
}

