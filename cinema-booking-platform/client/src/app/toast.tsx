import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../lib/api';

type Kind = 'info' | 'ok' | 'error';
interface Toast {
  id: number;
  kind: Kind;
  text: string;
}
interface ToastApi {
  show: (text: string, kind?: Kind) => void;
  error: (err: unknown) => void;
}

const Ctx = createContext<ToastApi | null>(null);

/** Translates API error codes into the active language, falling back to the server message. */
export function useErrorText() {
  const { t } = useTranslation();
  return (err: unknown): string => {
    if (err instanceof ApiError) {
      const key = `errors.${err.code}`;
      const translated = t(key, { ...(err.details ?? {}), defaultValue: '' });
      return translated || err.message || t('errors.GENERIC');
    }
    return t('errors.NETWORK');
  };
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const errorText = useErrorText();
  const show = useCallback((text: string, kind: Kind = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, kind, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4500);
  }, []);
  const error = useCallback((err: unknown) => show(errorText(err), 'error'), [show, errorText]);
  return (
    <Ctx.Provider value={{ show, error }}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`}>
            {t.text}
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}

export function useToast(): ToastApi {
  const c = useContext(Ctx);
  if (!c) throw new Error('useToast outside ToastProvider');
  return c;
}
