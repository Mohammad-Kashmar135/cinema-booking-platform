import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth, type AuthResponse } from '../app/auth';
import { useToast } from '../app/toast';
import { DevCode, ErrorBox, Field, Tabs } from '../components/ui';
import { api } from '../lib/api';

interface OtpResponse {
  sent: boolean;
  channel: 'EMAIL' | 'SMS';
  expiresInSeconds: number;
  retryAfterSeconds: number;
  devCode?: string;
}

declare global {
  interface Window {
    google?: {
      accounts: {
        id: {
          initialize: (cfg: { client_id: string; callback: (r: { credential: string }) => void }) => void;
          renderButton: (el: HTMLElement, opts: Record<string, unknown>) => void;
        };
      };
    };
  }
}

function useRedirectAfterLogin() {
  const location = useLocation();
  const navigate = useNavigate();
  const from = (location.state as { from?: string } | null)?.from;
  return () => navigate(from && from !== '/login' ? from : '/', { replace: true });
}

function GoogleButton({ onToken }: { onToken: (idToken: string) => void }) {
  const { i18n } = useTranslation();
  const ref = useRef<HTMLDivElement>(null);
  const providers = useQuery({ queryKey: ['auth-providers'], queryFn: () => api.get<{ google: boolean; googleClientId: string | null }>('/auth/providers') });
  const clientId = providers.data?.googleClientId || import.meta.env.VITE_GOOGLE_CLIENT_ID;
  useEffect(() => {
    if (!providers.data?.google || !clientId || !ref.current) return;
    const render = () => {
      window.google?.accounts.id.initialize({ client_id: clientId, callback: (r) => onToken(r.credential) });
      if (ref.current) window.google?.accounts.id.renderButton(ref.current, { theme: 'filled_black', size: 'large', width: 320, locale: i18n.language });
    };
    if (window.google) return render();
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = render;
    document.head.appendChild(s);
  }, [providers.data, clientId, i18n.language, onToken]);
  if (!providers.data?.google) return null;
  return <div ref={ref} style={{ display: 'flex', justifyContent: 'center' }} />;
}

export function LoginPage() {
  const { t } = useTranslation();
  const { login, acceptSession } = useAuth();
  const done = useRedirectAfterLogin();
  const [mode, setMode] = useState<'password' | 'otp'>('password');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [otp, setOtp] = useState<OtpResponse | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      if (mode === 'password') {
        await login(identifier, password);
        done();
      } else if (!otp) {
        setOtp(await api.post<OtpResponse>('/auth/otp/request', { identifier, purpose: 'LOGIN' }));
      } else {
        acceptSession(await api.post<AuthResponse>('/auth/otp/login', { identifier, code }));
        done();
      }
    });
  };

  return (
    <main className="container auth-wrap">
      <div className="panel auth-card stack">
        <h1>{t('auth.loginTitle')}</h1>
        <Tabs
          value={mode}
          onChange={(m) => {
            setMode(m);
            setOtp(null);
            setError(null);
          }}
          tabs={[
            { id: 'password', label: t('auth.withPassword') },
            { id: 'otp', label: t('auth.withCode') },
          ]}
        />
        <form className="stack" onSubmit={submit}>
          <Field label={t('auth.identifier')}>
            <input className="input" autoComplete="username" value={identifier} onChange={(e) => setIdentifier(e.target.value)} required dir="auto" />
          </Field>
          {mode === 'password' && (
            <Field label={t('auth.password')}>
              <input className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
            </Field>
          )}
          {mode === 'otp' && otp && (
            <>
              <p className="muted">{t('auth.codeSent', { channel: t(`channel.${otp.channel}`) })}</p>
              <DevCode code={otp.devCode} />
              <Field label={t('auth.code')}>
                <input className="input ltr" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} required />
              </Field>
            </>
          )}
          <ErrorBox error={error} />
          <button className="btn primary lg block" disabled={busy}>
            {mode === 'password' ? t('auth.login') : otp ? t('auth.verifyAndLogin') : t('auth.sendCode')}
          </button>
        </form>
        <div className="row between">
          <Link to="/forgot-password" className="muted">
            {t('auth.forgot')}
          </Link>
          <Link to="/register">{t('auth.createAccount')}</Link>
        </div>
        <GoogleButton
          onToken={(idToken) =>
            void run(async () => {
              acceptSession(await api.post<AuthResponse>('/auth/google', { idToken }));
              done();
            })
          }
        />
      </div>
    </main>
  );
}

export function RegisterPage() {
  const { t, i18n } = useTranslation();
  const { acceptSession } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const [form, setForm] = useState({ name: '', email: '', phone: '', password: '' });
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });

  return (
    <main className="container auth-wrap">
      <form
        className="panel auth-card stack"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          try {
            const res = await api.post<AuthResponse>('/auth/register', {
              name: form.name,
              email: form.email || undefined,
              phone: form.phone || undefined,
              password: form.password,
              preferredLanguage: i18n.language,
            });
            acceptSession(res);
            toast.show(t('auth.registered'), 'ok');
            navigate('/account', { state: { verification: res.verification } });
          } catch (err) {
            setError(err);
          } finally {
            setBusy(false);
          }
        }}
      >
        <h1>{t('auth.registerTitle')}</h1>
        <p className="muted">{t('auth.registerHint')}</p>
        <Field label={t('auth.name')}>
          <input className="input" autoComplete="name" value={form.name} onChange={set('name')} required minLength={2} />
        </Field>
        <Field label={t('auth.email')}>
          <input className="input ltr" type="email" autoComplete="email" value={form.email} onChange={set('email')} />
        </Field>
        <Field label={t('auth.phone')} hint={t('auth.phoneHint')}>
          <input className="input ltr" type="tel" autoComplete="tel" value={form.phone} onChange={set('phone')} />
        </Field>
        <Field label={t('auth.password')} hint={t('auth.passwordRule')}>
          <input className="input" type="password" autoComplete="new-password" value={form.password} onChange={set('password')} required minLength={8} />
        </Field>
        <ErrorBox error={error} />
        <button className="btn primary lg block" disabled={busy || (!form.email && !form.phone)}>
          {t('auth.createAccount')}
        </button>
        <p className="muted">
          {t('auth.haveAccount')} <Link to="/login">{t('auth.login')}</Link>
        </p>
      </form>
    </main>
  );
}

export function ForgotPasswordPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const toast = useToast();
  const [identifier, setIdentifier] = useState('');
  const [otp, setOtp] = useState<OtpResponse | null>(null);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  return (
    <main className="container auth-wrap">
      <form
        className="panel auth-card stack"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          try {
            if (!otp) setOtp(await api.post<OtpResponse>('/auth/otp/request', { identifier, purpose: 'RESET_PASSWORD' }));
            else {
              await api.post('/auth/password/reset', { identifier, code, newPassword: password });
              toast.show(t('auth.passwordReset'), 'ok');
              navigate('/login');
            }
          } catch (err) {
            setError(err);
          } finally {
            setBusy(false);
          }
        }}
      >
        <h1>{t('auth.forgotTitle')}</h1>
        <Field label={t('auth.identifier')}>
          <input className="input" value={identifier} onChange={(e) => setIdentifier(e.target.value)} required disabled={Boolean(otp)} dir="auto" />
        </Field>
        {otp && (
          <>
            <p className="muted">{t('auth.resetCodeSent')}</p>
            <DevCode code={otp.devCode} />
            <Field label={t('auth.code')}>
              <input className="input ltr" inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} required />
            </Field>
            <Field label={t('auth.newPassword')} hint={t('auth.passwordRule')}>
              <input className="input" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8} />
            </Field>
          </>
        )}
        <ErrorBox error={error} />
        <button className="btn primary lg block" disabled={busy}>
          {otp ? t('auth.resetPassword') : t('auth.sendCode')}
        </button>
      </form>
    </main>
  );
}
