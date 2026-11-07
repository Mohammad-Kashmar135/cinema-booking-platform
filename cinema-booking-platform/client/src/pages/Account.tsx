import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, NavLink, Outlet, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '../app/auth';
import { useToast } from '../app/toast';
import { ConfirmDialog, DevCode, Empty, ErrorBox, Field, Pagination, QrCode, Spinner, StatusBadge, Tabs } from '../components/ui';
import { api, download, mediaUrl } from '../lib/api';
import { dateTime, fullDate, localized, money, movieTitle, time } from '../lib/format';
import type { Booking, Paginated, Ticket } from '../lib/types';
import { PriceLines } from './Booking';

export function AccountLayout() {
  const { t } = useTranslation();
  const links = [
    ['/account', 'profile'],
    ['/account/bookings', 'bookings'],
    ['/account/tickets', 'tickets'],
    ['/account/wallet', 'wallet'],
    ['/account/notifications', 'notifications'],
    ['/account/security', 'security'],
  ];
  return (
    <main className="container">
      <h1>{t('account.title')}</h1>
      <nav className="tabs" aria-label={t('account.title')}>
        {links.map(([to, key]) => (
          <NavLink key={to} to={to} end style={({ isActive }) => ({ padding: '0.7rem 1rem', borderBlockEnd: `2px solid ${isActive ? 'var(--curtain)' : 'transparent'}`, color: isActive ? 'var(--screen)' : 'var(--muted)', whiteSpace: 'nowrap' })}>
            {t(`account.${key}`)}
          </NavLink>
        ))}
      </nav>
      <Outlet />
    </main>
  );
}

interface OtpState {
  devCode?: string;
  channel: 'EMAIL' | 'SMS';
}

function VerifyBlock({ channel, initial }: { channel: 'EMAIL' | 'SMS'; initial?: string }) {
  const { t } = useTranslation();
  const { setUser } = useAuth();
  const toast = useToast();
  const [sent, setSent] = useState<OtpState | null>(initial ? { channel, devCode: initial } : null);
  const [code, setCode] = useState('');
  return (
    <div className="alert warn stack" style={{ ['--space' as string]: '0.6rem' }}>
      <div>{t(channel === 'EMAIL' ? 'account.emailUnverified' : 'account.phoneUnverified')}</div>
      {sent ? (
        <>
          <DevCode code={sent.devCode} />
          <form
            className="row"
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                setUser(await api.post('/auth/verify/confirm', { channel, code }));
                toast.show(t('account.verified'), 'ok');
              } catch (err) {
                toast.error(err);
              }
            }}
          >
            <input className="input ltr" style={{ maxWidth: 160 }} inputMode="numeric" maxLength={6} placeholder="000000" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} aria-label={t('auth.code')} />
            <button className="btn primary">{t('account.confirm')}</button>
          </form>
        </>
      ) : null}
      <div>
        <button
          className="btn sm"
          onClick={async () => {
            try {
              setSent(await api.post<OtpState>('/auth/verify/request', { channel }));
            } catch (err) {
              toast.error(err);
            }
          }}
        >
          {sent ? t('account.resend') : t('account.sendVerification')}
        </button>
      </div>
    </div>
  );
}

export function ProfilePage() {
  const { t } = useTranslation();
  const { user, setUser } = useAuth();
  const toast = useToast();
  const location = useLocation();
  const initialCode = (location.state as { verification?: { devCode?: string; channel?: string } } | null)?.verification;
  const verifyFirst = (location.state as { verifyFirst?: boolean } | null)?.verifyFirst;
  const [name, setName] = useState(user?.name ?? '');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  if (!user) return null;
  return (
    <div className="grid-2">
      <section className="panel stack">
        {verifyFirst && <div className="alert danger">{t('account.verifyBeforeBooking')}</div>}
        <div className="row">
          {user.avatarUrl ? (
            <img src={mediaUrl(user.avatarUrl)} alt="" style={{ width: 64, height: 64, borderRadius: '50%', objectFit: 'cover' }} />
          ) : (
            <div style={{ width: 64, height: 64, borderRadius: '50%', background: 'var(--hall-2)', display: 'grid', placeItems: 'center', fontFamily: 'var(--font-display)', fontSize: '1.6rem' }}>{user.name[0]}</div>
          )}
          <label className="btn sm">
            {t('account.changeAvatar')}
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              hidden
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                const fd = new FormData();
                fd.append('file', f);
                try {
                  setUser(await api.post('/users/me/avatar', fd));
                } catch (err) {
                  toast.error(err);
                }
              }}
            />
          </label>
          {user.avatarUrl && (
            <button className="btn ghost sm" onClick={async () => setUser(await api.del('/users/me/avatar'))}>
              {t('account.removeAvatar')}
            </button>
          )}
        </div>
        <form
          className="stack"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              setUser(await api.patch('/users/me', { name }));
              toast.show(t('common.saved'), 'ok');
            } catch (err) {
              toast.error(err);
            }
          }}
        >
          <Field label={t('auth.name')}>
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} minLength={2} required />
          </Field>
          <button className="btn primary">{t('common.save')}</button>
        </form>
      </section>
      <section className="panel stack">
        <h3>{t('account.contacts')}</h3>
        <dl className="kv">
          <dt>{t('auth.email')}</dt>
          <dd className="ltr">{user.email ?? '—'}</dd>
          <dt>{t('auth.phone')}</dt>
          <dd className="ltr">{user.phone ?? '—'}</dd>
        </dl>
        {user.email && !user.emailVerified && <VerifyBlock channel="EMAIL" initial={initialCode?.channel === 'EMAIL' ? initialCode.devCode : undefined} />}
        {user.phone && !user.phoneVerified && <VerifyBlock channel="SMS" initial={initialCode?.channel === 'SMS' ? initialCode.devCode : undefined} />}
        <form
          className="row"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              const res = await api.post<{ user: typeof user }>('/users/me/email', { email });
              setUser(res.user);
              setEmail('');
              toast.show(t('account.contactChanged'), 'ok');
            } catch (err) {
              toast.error(err);
            }
          }}
        >
          <input className="input ltr" style={{ flex: 1 }} type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder={t('account.newEmail')} aria-label={t('account.newEmail')} required />
          <button className="btn">{t('account.change')}</button>
        </form>
        <form
          className="row"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              const res = await api.post<{ user: typeof user }>('/users/me/phone', { phone });
              setUser(res.user);
              setPhone('');
              toast.show(t('account.contactChanged'), 'ok');
            } catch (err) {
              toast.error(err);
            }
          }}
        >
          <input className="input ltr" style={{ flex: 1 }} type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder={t('account.newPhone')} aria-label={t('account.newPhone')} required />
          <button className="btn">{t('account.change')}</button>
        </form>
      </section>
    </div>
  );
}

export function SecurityPage() {
  const { t } = useTranslation();
  const { user, logout } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const sessions = useQuery({ queryKey: ['sessions'], queryFn: () => api.get<{ id: string; ip: string | null; userAgent: string | null; lastUsedAt: string; current: boolean }[]>('/auth/sessions') });
  const [pw, setPw] = useState({ currentPassword: '', newPassword: '' });
  const [deleteStep, setDeleteStep] = useState<null | { channel: 'EMAIL' | 'SMS'; devCode?: string }>(null);
  const [deleteCode, setDeleteCode] = useState('');
  const [forfeit, setForfeit] = useState(false);
  const [confirmLogoutAll, setConfirmLogoutAll] = useState(false);
  if (!user) return null;
  return (
    <div className="grid-2">
      <section className="panel stack">
        <h3>{t('account.changePassword')}</h3>
        <form
          className="stack"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await api.post('/auth/password/change', { ...pw, currentPassword: pw.currentPassword || undefined });
              setPw({ currentPassword: '', newPassword: '' });
              toast.show(t('account.passwordChanged'), 'ok');
            } catch (err) {
              toast.error(err);
            }
          }}
        >
          {user.hasPassword && (
            <Field label={t('account.currentPassword')}>
              <input className="input" type="password" autoComplete="current-password" value={pw.currentPassword} onChange={(e) => setPw({ ...pw, currentPassword: e.target.value })} required />
            </Field>
          )}
          <Field label={t('auth.newPassword')} hint={t('auth.passwordRule')}>
            <input className="input" type="password" autoComplete="new-password" value={pw.newPassword} onChange={(e) => setPw({ ...pw, newPassword: e.target.value })} required minLength={8} />
          </Field>
          <button className="btn primary">{t('account.changePassword')}</button>
        </form>
      </section>
      <section className="panel stack">
        <h3>{t('account.sessions')}</h3>
        {sessions.data?.map((s) => (
          <div key={s.id} className="row between">
            <span>
              <span className="ltr">{s.userAgent?.slice(0, 48) ?? '—'}</span>
              <br />
              <small className="muted">{dateTime(s.lastUsedAt)}</small>
            </span>
            {s.current && <span className="badge ok">{t('account.thisDevice')}</span>}
          </div>
        ))}
        <button className="btn danger" onClick={() => setConfirmLogoutAll(true)}>
          {t('account.logoutAll')}
        </button>
      </section>
      <section className="panel stack">
        <h3>{t('account.deleteTitle')}</h3>
        <p className="muted">{t('account.deleteBody')}</p>
        {!deleteStep ? (
          <div className="row">
            {user.email && (
              <button className="btn danger" onClick={async () => setDeleteStep({ channel: 'EMAIL', ...(await api.post<{ devCode?: string }>('/users/me/delete/request', { channel: 'EMAIL' }).catch((e) => (toast.error(e), {}))) })}>
                {t('account.deleteViaEmail')}
              </button>
            )}
            {user.phone && (
              <button className="btn danger" onClick={async () => setDeleteStep({ channel: 'SMS', ...(await api.post<{ devCode?: string }>('/users/me/delete/request', { channel: 'SMS' }).catch((e) => (toast.error(e), {}))) })}>
                {t('account.deleteViaSms')}
              </button>
            )}
          </div>
        ) : (
          <form
            className="stack"
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await api.post('/users/me/delete/confirm', { channel: deleteStep.channel, code: deleteCode, acknowledgeWalletForfeit: forfeit });
                await logout().catch(() => undefined);
                toast.show(t('account.deleted'), 'ok');
                navigate('/');
              } catch (err) {
                toast.error(err);
              }
            }}
          >
            <DevCode code={deleteStep.devCode} />
            <Field label={t('auth.code')}>
              <input className="input ltr" inputMode="numeric" maxLength={6} value={deleteCode} onChange={(e) => setDeleteCode(e.target.value.replace(/\D/g, ''))} required />
            </Field>
            <label className="check">
              <input type="checkbox" checked={forfeit} onChange={(e) => setForfeit(e.target.checked)} />
              {t('account.forfeitWallet')}
            </label>
            <button className="btn danger">{t('account.deleteConfirm')}</button>
          </form>
        )}
      </section>
      {confirmLogoutAll && (
        <ConfirmDialog
          title={t('account.logoutAll')}
          body={t('account.logoutAllBody')}
          confirmLabel={t('account.logoutAll')}
          danger
          onClose={() => setConfirmLogoutAll(false)}
          onConfirm={async () => {
            await api.post('/auth/logout-all');
            await logout().catch(() => undefined);
            navigate('/login');
          }}
        />
      )}
    </div>
  );
}

export function TicketCard({ ticket }: { ticket: Ticket }) {
  const { t } = useTranslation();
  return (
    <article className={`ticket ${ticket.status !== 'VALID' ? 'void' : ''}`}>
      <div className="main">
        <div className="title">{movieTitle(ticket.movie)}</div>
        <div>
          {fullDate(ticket.showtime.startsAt)} — <b className="num">{time(ticket.showtime.startsAt)}</b>
        </div>
        <div className="fields">
          <div>
            <small>{t('ticket.hall')}</small>
            <b>{localized(ticket.hall, 'name')}</b>
          </div>
          <div>
            <small>{t('ticket.level')}</small>
            <b>{localized(ticket.level, 'name')}</b>
          </div>
          <div>
            <small>{t('ticket.row')}</small>
            <b className="ltr">{ticket.row.code}</b>
          </div>
          <div>
            <small>{t('ticket.seat')}</small>
            <b className="ltr">{ticket.seat}</b>
          </div>
        </div>
        <small style={{ color: 'var(--paper-muted)' }}>
          {t('booking.number')} <span className="ltr">{ticket.bookingNumber}</span>
        </small>
      </div>
      <div className="stub-side">
        <QrCode value={ticket.qrPayload} size={132} />
        <span className="status">{t(`ticketStatus.${ticket.status}`)}</span>
      </div>
    </article>
  );
}

export function MyBookingsPage() {
  const { t } = useTranslation();
  const [page, setPage] = useState(1);
  const { data, isLoading, error } = useQuery({ queryKey: ['my-bookings', page], queryFn: () => api.get<Paginated<Booking>>(`/bookings/my?page=${page}&pageSize=10`) });
  if (isLoading) return <Spinner />;
  if (error) return <ErrorBox error={error} />;
  if (!data?.items.length)
    return (
      <Empty title={t('account.noBookings')}>
        <Link to="/movies" className="btn primary">
          {t('home.seeShowtimes')}
        </Link>
      </Empty>
    );
  return (
    <>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>{t('booking.number')}</th>
              <th>{t('booking.movie')}</th>
              <th>{t('booking.showtime')}</th>
              <th>{t('booking.seats')}</th>
              <th>{t('checkout.total')}</th>
              <th>{t('common.status')}</th>
            </tr>
          </thead>
          <tbody>
            {data.items.map((b) => (
              <tr key={b.id}>
                <td>
                  <Link to={`/account/bookings/${b.id}`} className="ltr">
                    {b.bookingNumber}
                  </Link>
                </td>
                <td>{movieTitle(b.showtime.movie)}</td>
                <td>{dateTime(b.showtime.startsAt)}</td>
                <td className="ltr">{b.seats.filter((s) => s.status !== 'RELEASED').map((s) => s.seatLabel).join(', ')}</td>
                <td className="num">{money(b.total)}</td>
                <td>
                  <StatusBadge status={b.status} group="bookingStatus" />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Pagination page={page} totalPages={data.totalPages} onChange={setPage} />
    </>
  );
}

export function BookingDetailPage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const toast = useToast();
  const location = useLocation();
  const booking = useQuery({ queryKey: ['booking', id], queryFn: () => api.get<Booking>(`/bookings/${id}`) });
  const tickets = useQuery({ queryKey: ['tickets', id], queryFn: () => api.get<Ticket[]>(`/tickets/booking/${id}`), enabled: booking.data?.status === 'CONFIRMED' || booking.data?.status === 'CANCELLED' });
  if (booking.isLoading) return <Spinner />;
  if (booking.error || !booking.data) return <ErrorBox error={booking.error} />;
  const b = booking.data;
  return (
    <div className="stack" style={{ ['--space' as string]: '1.5rem' }}>
      {(location.state as { justPaid?: boolean } | null)?.justPaid && <div className="alert ok">{t('checkout.successBody')}</div>}
      <div className="page-head no-print">
        <div>
          <h2 style={{ margin: 0 }}>{movieTitle(b.showtime.movie)}</h2>
          <div className="muted">
            <span className="ltr">{b.bookingNumber}</span> — {dateTime(b.showtime.startsAt)}
          </div>
        </div>
        <div className="row">
          <StatusBadge status={b.status} group="bookingStatus" />
          {b.status === 'CONFIRMED' && (
            <>
              <button className="btn" onClick={() => window.print()}>
                {t('ticket.print')}
              </button>
              <button className="btn primary" onClick={() => download(`/tickets/booking/${id}/pdf`, `tickets-${b.bookingNumber}.pdf`).catch(toast.error)}>
                {t('ticket.downloadPdf')}
              </button>
            </>
          )}
          {b.status === 'PENDING_PAYMENT' && (
            <Link className="btn primary" to={`/checkout/${b.id}`}>
              {t('checkout.continue')}
            </Link>
          )}
        </div>
      </div>
      {b.status === 'CANCELLED' && (
        <div className="alert warn">
          {t('booking.cancelledOn', { date: dateTime(b.cancelledAt) })} {b.cancelReason}
        </div>
      )}
      {tickets.data && (
        <div className="grid-2">
          {tickets.data.map((tk) => (
            <TicketCard key={tk.id} ticket={tk} />
          ))}
        </div>
      )}
      <div className="grid-2 no-print">
        <section className="panel summary" style={{ position: 'static' }}>
          <h3>{t('booking.payment')}</h3>
          <PriceLines q={b} />
          {b.payments?.map((p) => (
            <div key={p.id} className="row between" style={{ marginBlockStart: '0.5rem' }}>
              <span>{t(`payment.${p.method}`)}</span>
              <StatusBadge status={p.status} group="paymentStatus" />
            </div>
          ))}
        </section>
        <section className="panel">
          <h3>{t('booking.policyTitle')}</h3>
          <p className="muted">{t('booking.cancelPolicy')}</p>
          <Link to={`/support/new?bookingId=${b.id}`} className="btn">
            {t('support.askAboutBooking')}
          </Link>
        </section>
      </div>
    </div>
  );
}

export function MyTicketsPage() {
  const { t } = useTranslation();
  const [scope, setScope] = useState<'upcoming' | 'past'>('upcoming');
  const { data, isLoading, error } = useQuery({ queryKey: ['my-tickets', scope], queryFn: () => api.get<Ticket[]>(`/tickets/my?scope=${scope}`) });
  return (
    <>
      <Tabs
        value={scope}
        onChange={setScope}
        tabs={[
          { id: 'upcoming', label: t('ticket.upcoming') },
          { id: 'past', label: t('ticket.past') },
        ]}
      />
      {isLoading ? (
        <Spinner />
      ) : error ? (
        <ErrorBox error={error} />
      ) : !data?.length ? (
        <Empty title={t('ticket.none')} />
      ) : (
        <div className="grid-2">
          {data.map((tk) => (
            <Link key={tk.id} to={`/account/bookings/${tk.bookingId}`} style={{ color: 'inherit' }}>
              <TicketCard ticket={tk} />
            </Link>
          ))}
        </div>
      )}
    </>
  );
}

interface WalletData {
  balance: number;
  ledger: Paginated<{ id: string; type: string; amount: number; balanceAfter: number; reason: string; createdAt: string; booking?: { bookingNumber: string } | null }>;
}

export function WalletPage() {
  const { t } = useTranslation();
  const [page, setPage] = useState(1);
  const { data, isLoading } = useQuery({ queryKey: ['wallet', page], queryFn: () => api.get<WalletData>(`/wallet?page=${page}`) });
  if (isLoading || !data) return <Spinner />;
  return (
    <div className="stack">
      <div className="stat" style={{ maxWidth: 360 }}>
        <span>{t('wallet.balance')}</span>
        <b className="num">{money(data.balance)}</b>
        <span>{t('wallet.rules')}</span>
      </div>
      <WalletLedger ledger={data.ledger} />
      <Pagination page={page} totalPages={data.ledger.totalPages} onChange={setPage} />
    </div>
  );
}

export function WalletLedger({ ledger }: { ledger: WalletData['ledger'] }) {
  const { t } = useTranslation();
  if (!ledger.items.length) return <Empty title={t('wallet.empty')} />;
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th>{t('common.date')}</th>
            <th>{t('wallet.type')}</th>
            <th>{t('common.reason')}</th>
            <th>{t('wallet.amount')}</th>
            <th>{t('wallet.balanceAfter')}</th>
          </tr>
        </thead>
        <tbody>
          {ledger.items.map((x) => (
            <tr key={x.id}>
              <td>{dateTime(x.createdAt)}</td>
              <td>{t(`walletTx.${x.type}`)}</td>
              <td>
                {x.reason} {x.booking && <span className="ltr faint">{x.booking.bookingNumber}</span>}
              </td>
              <td className="num" style={{ color: x.amount < 0 ? 'var(--danger)' : 'var(--ok)' }}>
                {x.amount > 0 ? '+' : ''}
                {money(x.amount)}
              </td>
              <td className="num">{money(x.balanceAfter)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function NotificationsPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const { data, isLoading } = useQuery({
    queryKey: ['notifications', page],
    queryFn: () => api.get<Paginated<{ id: string; title: string; body: string; readAt: string | null; createdAt: string; data?: { bookingId?: string; showtimeId?: string } }> & { unread: number }>(`/notifications?page=${page}`),
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ['notifications'] });
  if (isLoading || !data) return <Spinner />;
  return (
    <div className="stack">
      <div className="row between">
        <span className="muted">{t('notifications.unread', { count: data.unread })}</span>
        <button className="btn sm" onClick={async () => (await api.post('/notifications/read-all'), refresh())}>
          {t('notifications.markAll')}
        </button>
      </div>
      {!data.items.length && <Empty title={t('notifications.none')} />}
      {data.items.map((n) => (
        <article key={n.id} className="panel" style={{ borderInlineStart: n.readAt ? undefined : '3px solid var(--marquee)' }}>
          <div className="row between">
            <strong>{n.title}</strong>
            <small className="muted">{dateTime(n.createdAt)}</small>
          </div>
          <p style={{ margin: '0.4rem 0' }}>{n.body}</p>
          <div className="row">
            {n.data?.bookingId && (
              <Link className="btn sm" to={`/account/bookings/${n.data.bookingId}`}>
                {t('notifications.openBooking')}
              </Link>
            )}
            {n.data?.showtimeId && !n.data.bookingId && (
              <Link className="btn sm" to={`/showtimes/${n.data.showtimeId}`}>
                {t('notifications.openShowtime')}
              </Link>
            )}
            {!n.readAt && (
              <button className="btn ghost sm" onClick={async () => (await api.post(`/notifications/${n.id}/read`), refresh())}>
                {t('notifications.markRead')}
              </button>
            )}
            <button className="btn ghost sm" onClick={async () => (await api.del(`/notifications/${n.id}`), refresh())}>
              {t('common.delete')}
            </button>
          </div>
        </article>
      ))}
      <Pagination page={page} totalPages={data.totalPages} onChange={setPage} />
    </div>
  );
}
