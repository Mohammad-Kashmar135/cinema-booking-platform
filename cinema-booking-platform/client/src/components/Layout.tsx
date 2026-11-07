import { useQuery } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Navigate, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../app/auth';
import { useCinemaName, usePublicSettings } from '../app/settings';
import { useTheme } from '../app/theme';
import { setLanguage } from '../i18n';
import { api, mediaUrl } from '../lib/api';
import { dateTime } from '../lib/format';
import { Spinner } from './ui';

function LanguageSwitch() {
  const { i18n } = useTranslation();
  const { user } = useAuth();
  const next = i18n.language === 'ar' ? 'en' : 'ar';
  return (
    <button
      className="btn ghost sm"
      lang={next}
      onClick={() => {
        setLanguage(next);
        if (user) void api.patch('/users/me', { preferredLanguage: next }).catch(() => undefined);
      }}
      aria-label={next === 'en' ? 'Switch to English' : 'التبديل إلى العربية'}
    >
      <span className="lang-full">{next === 'en' ? 'English' : 'العربية'}</span>
      <span className="lang-short" aria-hidden="true">
        {next === 'en' ? 'EN' : 'ع'}
      </span>
    </button>
  );
}

function ThemeToggle() {
  const { theme, toggleTheme } = useTheme();
  const { t } = useTranslation();
  return (
    <button className="theme-toggle" onClick={toggleTheme} aria-label={theme === 'dark' ? t('theme.light') : t('theme.dark')} title={theme === 'dark' ? t('theme.light') : t('theme.dark')}>
      {theme === 'dark' ? (
        // Sun icon — switch to light
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" />
        </svg>
      ) : (
        // Moon icon — switch to dark
        <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M21 12.79A9 9 0 1 1 11.21 3a7 7 0 0 0 9.79 9.79z" />
        </svg>
      )}
    </button>
  );
}

function NotificationBell() {
  const { t } = useTranslation();
  const { data } = useQuery({
    queryKey: ['notifications', 'count'],
    queryFn: () => api.get<{ unread: number }>('/notifications?pageSize=1'),
    refetchInterval: 60_000,
  });
  return (
    <Link to="/account/notifications" className="btn ghost icon-btn" aria-label={t('nav.notifications')}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
        <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
      </svg>
      {data && data.unread > 0 && <span className="dot-badge">{data.unread > 99 ? '99+' : data.unread}</span>}
    </Link>
  );
}

function MaintenanceBar() {
  const { t, i18n } = useTranslation();
  const [details, setDetails] = useState<{ endsAt?: string; messageEn?: string; messageAr?: string } | null>(null);
  const { data } = useQuery({
    queryKey: ['maintenance'],
    queryFn: () => api.get<{ active: boolean; window: typeof details; upcoming: (typeof details & { startsAt: string }) | null }>('/maintenance/status'),
    refetchInterval: 60_000,
  });
  useEffect(() => {
    const on = (e: Event) => setDetails((e as CustomEvent).detail ?? {});
    window.addEventListener('cb:maintenance', on);
    return () => window.removeEventListener('cb:maintenance', on);
  }, []);
  const w = details ?? (data?.active ? data.window : null);
  if (w) {
    const msg = i18n.language === 'ar' ? w.messageAr : w.messageEn;
    return (
      <div className="maintenance-bar" role="alert">
        {t('maintenance.active', { until: dateTime(w.endsAt) })} {msg}
      </div>
    );
  }
  if (data?.upcoming) {
    return <div className="maintenance-bar">{t('maintenance.upcoming', { from: dateTime(data.upcoming.startsAt), until: dateTime(data.upcoming.endsAt) })}</div>;
  }
  return null;
}

export function Header() {
  const { t } = useTranslation();
  const { user, logout } = useAuth();
  const name = useCinemaName();
  const { data: settings } = usePublicSettings();
  const [open, setOpen] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();
  useEffect(() => setOpen(false), [location.pathname]);
  // Lock page scroll while the mobile drawer is open.
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);
  const isStaff = user?.isStaff;
  return (
    <header className="site-header">
      <div className="container">
        <button className="btn ghost icon-btn menu-toggle" aria-expanded={open} aria-label={t('nav.menu')} onClick={() => setOpen((o) => !o)}>
          ☰
        </button>
        <Link to="/" className="brand">
          {settings?.cinema.logoUrl ? <img src={mediaUrl(settings.cinema.logoUrl)} alt="" /> : <span className="bulb" aria-hidden="true" />}
          <span>{name || t('brand')}</span>
        </Link>
        <button className={`nav-overlay ${open ? 'open' : ''}`} aria-hidden="true" tabIndex={-1} onClick={() => setOpen(false)} />
        <nav className={`nav ${open ? 'open' : ''}`} aria-label={t('nav.main')}>
          <NavLink to="/" end>
            {t('nav.home')}
          </NavLink>
          <NavLink to="/movies">{t('nav.movies')}</NavLink>
          {user && <NavLink to="/account/tickets">{t('nav.myTickets')}</NavLink>}
          <NavLink to="/support">{t('nav.support')}</NavLink>
          {isStaff && <NavLink to="/staff">{t('nav.staff')}</NavLink>}
          {user?.roles.includes('SUPER_ADMIN') && <NavLink to="/admin">{t('nav.admin')}</NavLink>}
          {user && (
            <div className="nav-account">
              <NavLink to="/account">{user.name.split(' ')[0]}</NavLink>
              <button
                className="btn ghost sm"
                onClick={async () => {
                  await logout();
                  navigate('/');
                }}
              >
                {t('nav.logout')}
              </button>
            </div>
          )}
        </nav>
        <div className="header-tools">
          <ThemeToggle />
          <LanguageSwitch />
          {user ? (
            <>
              <NotificationBell />
              <Link to="/account" className="btn sm hide-sm">
                {user.name.split(' ')[0]}
              </Link>
              <button
                className="btn ghost sm hide-sm"
                onClick={async () => {
                  await logout();
                  navigate('/');
                }}
              >
                {t('nav.logout')}
              </button>
            </>
          ) : (
            <Link to="/login" state={{ from: location.pathname }} className="btn primary sm">
              {t('nav.login')}
            </Link>
          )}
        </div>
      </div>
    </header>
  );
}

export function Footer() {
  const { t, i18n } = useTranslation();
  const { data } = usePublicSettings();
  const ar = i18n.language === 'ar';
  const w = data?.whatsapp;
  const wa = w?.enabled ? `https://wa.me/${w.number.replace(/\D/g, '')}?text=${encodeURIComponent(ar ? w.messageAr : w.messageEn)}` : null;
  return (
    <>
      <footer className="site-footer">
        <div className="container">
          <div>
            <strong>{data ? (ar ? data.cinema.nameAr : data.cinema.nameEn) : t('brand')}</strong>
            <div>{data && (ar ? data.cinema.addressAr : data.cinema.addressEn)}</div>
            <div>{data && (ar ? data.cinema.operatingHoursAr : data.cinema.operatingHoursEn)}</div>
          </div>
          <div>
            <div className="ltr">{data?.cinema.phone}</div>
            <div>{data?.cinema.email}</div>
          </div>
          <div className="faint">{t('footer.currency')}</div>
        </div>
      </footer>
      {wa && (
        <a className="whatsapp-fab no-print" href={wa} target="_blank" rel="noopener noreferrer" aria-label={t('support.whatsapp')}>
          <svg width="28" height="28" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.2-.4.2-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.7 11.8 11.8 0 0 0 4.5 4c1.7.7 2.3.8 3.2.6.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.1-1.2l-.5-.3Z" />
          </svg>
        </a>
      )}
    </>
  );
}

export function SiteLayout() {
  return (
    <>
      <MaintenanceBar />
      <Header />
      <Outlet />
      <Footer />
    </>
  );
}

export function RequireAuth({ children }: { children: ReactNode }) {
  const { user, ready } = useAuth();
  const location = useLocation();
  if (!ready) return <Spinner />;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  return <>{children}</>;
}

export function RequireStaff({ children, permission, superAdmin }: { children: ReactNode; permission?: string; superAdmin?: boolean }) {
  const { user, ready, can, isSuperAdmin } = useAuth();
  const { t } = useTranslation();
  const location = useLocation();
  if (!ready) return <Spinner />;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  const allowed = user.isStaff && (superAdmin ? isSuperAdmin : permission ? can(permission) : true);
  if (!allowed) {
    return (
      <div className="empty">
        <h3>{t('errors.PERMISSION_DENIED')}</h3>
        <Link to="/" className="btn">
          {t('nav.home')}
        </Link>
      </div>
    );
  }
  return <>{children}</>;
}

interface AdminLink {
  to: string;
  key: string;
  permission?: string;
  superAdmin?: boolean;
}
const ADMIN_GROUPS: { key: string; links: AdminLink[] }[] = [
  { key: 'overview', links: [{ to: '/admin', key: 'dashboard' }, { to: '/admin/reports', key: 'reports', permission: 'reports.view' }] },
  {
    key: 'catalogue',
    links: [
      { to: '/admin/movies', key: 'movies', permission: 'movies.manage' },
      { to: '/admin/genres', key: 'genres', permission: 'genres.manage' },
      { to: '/admin/banners', key: 'banners', permission: 'banners.manage' },
    ],
  },
  {
    key: 'venue',
    links: [
      { to: '/admin/showtimes', key: 'showtimes', permission: 'showtimes.manage' },
      { to: '/admin/halls', key: 'halls', permission: 'halls.manage' },
      { to: '/admin/pricing', key: 'pricing', permission: 'pricing.manage' },
    ],
  },
  {
    key: 'commerce',
    links: [
      { to: '/admin/discounts', key: 'discounts', permission: 'discounts.manage' },
      { to: '/admin/promo-codes', key: 'promoCodes', permission: 'promo_codes.manage' },
      { to: '/admin/bookings', key: 'bookings', permission: 'bookings.view' },
      { to: '/admin/payments', key: 'payments', permission: 'payments.view' },
    ],
  },
  {
    key: 'people',
    links: [
      { to: '/admin/customers', key: 'customers', permission: 'customers.view' },
      { to: '/admin/support', key: 'support', permission: 'support.manage' },
      { to: '/admin/staff', key: 'staff', superAdmin: true },
    ],
  },
  {
    key: 'platform',
    links: [
      { to: '/admin/notifications', key: 'notifications', superAdmin: true },
      { to: '/admin/settings', key: 'settings', superAdmin: true },
      { to: '/admin/maintenance', key: 'maintenance', superAdmin: true },
      { to: '/admin/backups', key: 'backups', permission: 'backups.manage' },
      { to: '/admin/audit', key: 'audit', permission: 'audit.view' },
    ],
  },
];

export function AdminLayout() {
  const { t } = useTranslation();
  const { can, isSuperAdmin } = useAuth();
  return (
    <RequireStaff>
      <div className="admin-shell">
        <aside className="admin-side" aria-label={t('nav.admin')}>
          {ADMIN_GROUPS.map((g) => {
            const links = g.links.filter((l) => (l.superAdmin ? isSuperAdmin : l.permission ? can(l.permission) : true));
            if (!links.length) return null;
            return (
              <div key={g.key}>
                <h4>{t(`admin.groups.${g.key}`)}</h4>
                {links.map((l) => (
                  <NavLink key={l.to} to={l.to} end={l.to === '/admin'}>
                    {t(`admin.nav.${l.key}`)}
                  </NavLink>
                ))}
              </div>
            );
          })}
        </aside>
        <div className="admin-main">
          <Outlet />
        </div>
      </div>
    </RequireStaff>
  );
}
