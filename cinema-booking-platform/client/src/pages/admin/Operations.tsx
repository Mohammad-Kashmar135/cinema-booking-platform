import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';
import { useAuth } from '../../app/auth';
import { useToast } from '../../app/toast';
import { ConfirmDialog, Empty, ErrorBox, Field, Modal, Pagination, Spinner, StatusBadge } from '../../components/ui';
import { api, qs } from '../../lib/api';
import { dateTime, localized, money, movieTitle, time } from '../../lib/format';
import type { Paginated, Payment, Profile } from '../../lib/types';
import { WalletLedger } from '../Account';
import { BookingAdminDetail, BookingSearch } from '../staff/Bookings';

interface Dashboard {
  todayRevenue: number;
  todayTickets: number;
  pendingSupport: number;
  activeHolds: number;
  activeCustomers: number;
  upcomingShowtimes: { id: string; startsAt: string; movie: { title: string; titleAr: string | null }; hall: { nameEn: string; nameAr: string }; sold: number; capacity: number }[];
}

export function DashboardPage() {
  const { t } = useTranslation();
  const { user, can } = useAuth();
  const { data, isLoading } = useQuery({ queryKey: ['dashboard'], queryFn: () => api.get<Dashboard>('/admin/dashboard'), refetchInterval: 60_000 });
  if (isLoading || !data) return <Spinner />;
  return (
    <div className="stack" style={{ ['--space' as string]: '1.5rem' }}>
      <h1>{t('dashboard.greeting', { name: user?.name.split(' ')[0] })}</h1>
      <div className="grid-3">
        <div className="stat">
          <span>{t('dashboard.todayRevenue')}</span>
          <b className="num">{money(data.todayRevenue)}</b>
        </div>
        <div className="stat">
          <span>{t('dashboard.todayTickets')}</span>
          <b className="num">{data.todayTickets}</b>
        </div>
        <div className="stat">
          <span>{t('dashboard.activeHolds')}</span>
          <b className="num">{data.activeHolds}</b>
        </div>
        <div className="stat">
          <span>{t('dashboard.openSupport')}</span>
          <b className="num">{data.pendingSupport}</b>
        </div>
        <div className="stat">
          <span>{t('dashboard.customers')}</span>
          <b className="num">{data.activeCustomers}</b>
        </div>
      </div>
      <section>
        <h2>{t('dashboard.upcoming')}</h2>
        {!data.upcomingShowtimes.length ? (
          <p className="muted">{t('movies.noShowtimes')}</p>
        ) : (
          <div className="bar-chart">
            {data.upcomingShowtimes.map((s) => (
              <div key={s.id} className="bar">
                <span>
                  <span className="num">{dateTime(s.startsAt)}</span> — {movieTitle(s.movie)}
                </span>
                <div className="track" role="img" aria-label={`${s.sold}/${s.capacity}`}>
                  <div className="fill" style={{ width: `${Math.round((s.sold / Math.max(1, s.capacity)) * 100)}%` }} />
                </div>
                <span className="num">
                  {s.sold}/{s.capacity}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
      <div className="row">
        {can('tickets.scan') && (
          <Link className="btn" to="/staff/scanner">
            {t('staff.scanner')}
          </Link>
        )}
        {can('box_office.sell') && (
          <Link className="btn" to="/staff/box-office">
            {t('staff.boxOffice')}
          </Link>
        )}
      </div>
    </div>
  );
}

export function AdminBookingsPage() {
  const { t } = useTranslation();
  return (
    <>
      <h1>{t('admin.nav.bookings')}</h1>
      <BookingSearch base="/admin/bookings" />
    </>
  );
}
export const AdminBookingDetailPage = BookingAdminDetail;

type PaymentRow = Payment & { booking: { id: string; bookingNumber: string; customerName: string; status: string }; recordedBy?: { name: string } | null };

export function PaymentsPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const [filters, setFilters] = useState({ status: '', method: '', search: '' });
  const [page, setPage] = useState(1);
  const { data, isLoading } = useQuery({ queryKey: ['admin-payments', filters, page], queryFn: () => api.get<Paginated<PaymentRow>>(`/payments${qs({ ...filters, page })}`) });
  const [refunding, setRefunding] = useState<PaymentRow | null>(null);
  const [refund, setRefund] = useState({ amount: '', destination: 'ORIGINAL_METHOD' });
  return (
    <>
      <div className="page-head">
        <h1>{t('admin.nav.payments')}</h1>
        <div className="row">
          <input className="input" placeholder={t('bookingsAdmin.searchHint')} value={filters.search} onChange={(e) => setFilters({ ...filters, search: e.target.value })} aria-label={t('common.search')} />
          <select className="input" style={{ width: 'auto' }} value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })} aria-label={t('common.status')}>
            <option value="">{t('common.all')}</option>
            {['SUCCEEDED', 'PENDING', 'FAILED', 'REFUNDED', 'PARTIALLY_REFUNDED', 'CANCELLED'].map((s) => (
              <option key={s} value={s}>
                {t(`paymentStatus.${s}`)}
              </option>
            ))}
          </select>
          <select className="input" style={{ width: 'auto' }} value={filters.method} onChange={(e) => setFilters({ ...filters, method: e.target.value })} aria-label={t('checkout.method')}>
            <option value="">{t('common.all')}</option>
            {['MOCK', 'CASH', 'SHAM_CASH', 'WALLET'].map((m) => (
              <option key={m} value={m}>
                {t(`payment.${m}`)}
              </option>
            ))}
          </select>
        </div>
      </div>
      {isLoading || !data ? (
        <Spinner />
      ) : !data.items.length ? (
        <Empty title={t('common.nothingYet')} />
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>{t('common.date')}</th>
                <th>{t('booking.number')}</th>
                <th>{t('admin.customer')}</th>
                <th>{t('checkout.method')}</th>
                <th>{t('wallet.amount')}</th>
                <th>{t('payments.refunded')}</th>
                <th>{t('payments.recordedBy')}</th>
                <th>{t('common.status')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data.items.map((p) => (
                <tr key={p.id}>
                  <td>{dateTime(p.createdAt)}</td>
                  <td className="ltr">
                    <Link to={`/admin/bookings/${p.booking.id}`}>{p.booking.bookingNumber}</Link>
                  </td>
                  <td>{p.booking.customerName}</td>
                  <td>{t(`payment.${p.method}`)}</td>
                  <td className="num">{money(p.amount)}</td>
                  <td className="num">{p.refundedAmount ? money(p.refundedAmount) : '—'}</td>
                  <td>{p.recordedBy?.name ?? '—'}</td>
                  <td>
                    <StatusBadge status={p.status} group="paymentStatus" />
                  </td>
                  <td>
                    {can('refunds.manage') && ['SUCCEEDED', 'PARTIALLY_REFUNDED'].includes(p.status) && (
                      <button className="btn sm" onClick={() => (setRefund({ amount: String(p.amount - p.refundedAmount), destination: 'ORIGINAL_METHOD' }), setRefunding(p))}>
                        {t('payments.refund')}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data && <Pagination page={page} totalPages={data.totalPages} onChange={setPage} />}
      {refunding && (
        <ConfirmDialog
          title={t('payments.refund')}
          body={t('payments.refundBody', { remaining: money(refunding.amount - refunding.refundedAmount) })}
          confirmLabel={t('payments.refund')}
          danger
          requireReason
          onClose={() => setRefunding(null)}
          onConfirm={async (reason) => {
            await api.post(`/payments/${refunding.id}/refunds`, { amount: Number(refund.amount), destination: refund.destination, reason });
            toast.show(t('payments.refunded'), 'ok');
            void qc.invalidateQueries({ queryKey: ['admin-payments'] });
          }}
        >
          <Field label={t('wallet.amount')}>
            <input className="input" type="number" min={1} max={refunding.amount - refunding.refundedAmount} value={refund.amount} onChange={(e) => setRefund({ ...refund, amount: e.target.value })} />
          </Field>
          <Field label={t('bookingsAdmin.refundTo')}>
            <select className="input" value={refund.destination} onChange={(e) => setRefund({ ...refund, destination: e.target.value })}>
              {['ORIGINAL_METHOD', 'CASH', 'WALLET'].map((d) => (
                <option key={d} value={d}>
                  {t(`refundDestination.${d}`)}
                </option>
              ))}
            </select>
          </Field>
        </ConfirmDialog>
      )}
    </>
  );
}

interface CustomerRow {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  status: string;
  statusReason: string | null;
  createdAt: string;
  wallet: { balance: number } | null;
  _count: { bookings: number };
}

export function CustomersPage() {
  const { t } = useTranslation();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const { data, isLoading } = useQuery({ queryKey: ['customers', search, status, page], queryFn: () => api.get<Paginated<CustomerRow>>(`/users${qs({ search, status, page })}`) });
  return (
    <>
      <div className="page-head">
        <h1>{t('admin.nav.customers')}</h1>
        <div className="row">
          <input className="input" placeholder={t('customers.searchHint')} value={search} onChange={(e) => setSearch(e.target.value)} aria-label={t('common.search')} />
          <select className="input" style={{ width: 'auto' }} value={status} onChange={(e) => setStatus(e.target.value)} aria-label={t('common.status')}>
            <option value="">{t('common.all')}</option>
            {['ACTIVE', 'DISABLED', 'BANNED', 'DELETED'].map((s) => (
              <option key={s} value={s}>
                {t(`userStatus.${s}`)}
              </option>
            ))}
          </select>
        </div>
      </div>
      {isLoading || !data ? (
        <Spinner />
      ) : !data.items.length ? (
        <Empty title={t('common.nothingYet')} />
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>{t('auth.name')}</th>
                <th>{t('auth.email')}</th>
                <th>{t('auth.phone')}</th>
                <th>{t('admin.nav.bookings')}</th>
                <th>{t('wallet.balance')}</th>
                <th>{t('common.created')}</th>
                <th>{t('common.status')}</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((c) => (
                <tr key={c.id}>
                  <td>
                    <Link to={`/admin/customers/${c.id}`}>{c.name}</Link>
                  </td>
                  <td className="ltr">{c.email ?? '—'}</td>
                  <td className="ltr">{c.phone ?? '—'}</td>
                  <td>{c._count.bookings}</td>
                  <td className="num">{money(c.wallet?.balance ?? 0)}</td>
                  <td>{dateTime(c.createdAt)}</td>
                  <td>
                    <StatusBadge status={c.status} group="userStatus" />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data && <Pagination page={page} totalPages={data.totalPages} onChange={setPage} />}
    </>
  );
}

export function CustomerDetailPage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const { can } = useAuth();
  const toast = useToast();
  const qc = useQueryClient();
  const customer = useQuery({
    queryKey: ['customer', id],
    queryFn: () =>
      api.get<CustomerRow & { statusChangedAt: string | null; bookings: { id: string; bookingNumber: string; status: string; total: number; createdAt: string; showtime: { startsAt: string; movie: { title: string } } }[] }>(`/users/${id}`),
  });
  const wallet = useQuery({ queryKey: ['customer-wallet', id], queryFn: () => api.get<{ balance: number; ledger: Paginated<never> }>(`/wallet/users/${id}`), enabled: can('wallet.manage') });
  const [action, setAction] = useState<null | 'ACTIVE' | 'DISABLED' | 'BANNED' | 'wallet'>(null);
  const [amount, setAmount] = useState('');
  if (customer.isLoading || !customer.data) return <Spinner />;
  const c = customer.data;
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['customer', id] });
    void qc.invalidateQueries({ queryKey: ['customer-wallet', id] });
  };
  return (
    <div className="stack" style={{ ['--space' as string]: '1.25rem' }}>
      <div className="page-head">
        <div>
          <h1 style={{ margin: 0 }}>{c.name}</h1>
          <StatusBadge status={c.status} group="userStatus" /> {c.statusReason && <span className="muted">{c.statusReason}</span>}
        </div>
        {can('customers.manage') && c.status !== 'DELETED' && (
          <div className="row">
            {c.status !== 'ACTIVE' && (
              <button className="btn" onClick={() => setAction('ACTIVE')}>
                {t('customers.enable')}
              </button>
            )}
            {c.status === 'ACTIVE' && (
              <button className="btn" onClick={() => setAction('DISABLED')}>
                {t('customers.disable')}
              </button>
            )}
            {c.status !== 'BANNED' && (
              <button className="btn danger" onClick={() => setAction('BANNED')}>
                {t('customers.ban')}
              </button>
            )}
          </div>
        )}
      </div>
      <div className="grid-2">
        <section className="panel">
          <dl className="kv">
            <dt>{t('auth.email')}</dt>
            <dd className="ltr">{c.email ?? '—'}</dd>
            <dt>{t('auth.phone')}</dt>
            <dd className="ltr">{c.phone ?? '—'}</dd>
            <dt>{t('common.created')}</dt>
            <dd>{dateTime(c.createdAt)}</dd>
            {c.statusChangedAt && (
              <>
                <dt>{t('customers.statusChanged')}</dt>
                <dd>{dateTime(c.statusChangedAt)}</dd>
              </>
            )}
          </dl>
        </section>
        {wallet.data && (
          <section className="panel stack">
            <div className="row between">
              <h3 style={{ margin: 0 }}>
                {t('wallet.balance')}: <span className="num">{money(wallet.data.balance)}</span>
              </h3>
              <button className="btn sm" onClick={() => setAction('wallet')}>
                {t('customers.adjustWallet')}
              </button>
            </div>
            <WalletLedger ledger={wallet.data.ledger} />
          </section>
        )}
      </div>
      <section>
        <h2>{t('admin.nav.bookings')}</h2>
        {!c.bookings.length ? (
          <p className="muted">{t('account.noBookings')}</p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <tbody>
                {c.bookings.map((b) => (
                  <tr key={b.id}>
                    <td className="ltr">
                      <Link to={`/admin/bookings/${b.id}`}>{b.bookingNumber}</Link>
                    </td>
                    <td>{b.showtime.movie.title}</td>
                    <td>{dateTime(b.showtime.startsAt)}</td>
                    <td className="num">{money(b.total)}</td>
                    <td>
                      <StatusBadge status={b.status} group="bookingStatus" />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {action && action !== 'wallet' && (
        <ConfirmDialog
          title={t(`customers.confirm${action}`)}
          confirmLabel={t(`customers.${action === 'ACTIVE' ? 'enable' : action === 'DISABLED' ? 'disable' : 'ban'}`)}
          danger={action !== 'ACTIVE'}
          requireReason={action === 'BANNED'}
          onClose={() => setAction(null)}
          onConfirm={async (reason) => {
            await api.patch(`/users/${id}/status`, { status: action, reason: reason || undefined });
            refresh();
          }}
        />
      )}
      {action === 'wallet' && (
        <ConfirmDialog
          title={t('customers.adjustWallet')}
          body={t('customers.adjustHint')}
          confirmLabel={t('common.save')}
          requireReason
          onClose={() => setAction(null)}
          onConfirm={async (reason) => {
            await api.post(`/wallet/users/${id}/adjust`, { amount: Number(amount), reason });
            toast.show(t('common.saved'), 'ok');
            setAmount('');
            refresh();
          }}
        >
          <Field label={t('wallet.amount')}>
            <input className="input" type="number" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </Field>
        </ConfirmDialog>
      )}
    </div>
  );
}

interface PermissionDef {
  code: string;
  group: string;
  descriptionEn: string;
  descriptionAr: string;
}

export function StaffPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  const staff = useQuery({ queryKey: ['staff'], queryFn: () => api.get<Profile[]>('/admin/staff') });
  const perms = useQuery({ queryKey: ['permissions'], queryFn: () => api.get<PermissionDef[]>('/permissions') });
  const [editing, setEditing] = useState<Profile | 'new' | null>(null);
  const [form, setForm] = useState({ name: '', email: '', phone: '', password: '', roles: ['STAFF_CLERK'] as string[], permissions: [] as string[], status: 'ACTIVE' });
  const [pwFor, setPwFor] = useState<Profile | null>(null);
  const [newPw, setNewPw] = useState('');
  const [error, setError] = useState<unknown>(null);
  const refresh = () => void qc.invalidateQueries({ queryKey: ['staff'] });

  const open = (p: Profile | 'new') => {
    setError(null);
    setEditing(p);
    setForm(
      p === 'new'
        ? { name: '', email: '', phone: '', password: '', roles: ['STAFF_CLERK'], permissions: [], status: 'ACTIVE' }
        : { name: p.name, email: p.email ?? '', phone: p.phone ?? '', password: '', roles: p.roles, permissions: p.permissions, status: p.status },
    );
  };
  const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const groups = [...new Set((perms.data ?? []).map((p) => p.group))];

  const save = async () => {
    try {
      if (editing === 'new') {
        await api.post('/admin/staff', { name: form.name, email: form.email, phone: form.phone || undefined, password: form.password, roles: form.roles, permissions: form.roles.includes('ADMIN') ? form.permissions : [] });
      } else if (editing) {
        await api.patch(`/admin/staff/${editing.id}`, { name: form.name, email: form.email, phone: form.phone || undefined, roles: form.roles, status: form.status });
        if (form.roles.includes('ADMIN')) await api.put(`/admin/staff/${editing.id}/permissions`, { permissions: form.permissions });
      }
      setEditing(null);
      refresh();
    } catch (e) {
      setError(e);
    }
  };

  return (
    <>
      <div className="page-head">
        <h1>{t('admin.nav.staff')}</h1>
        <button className="btn primary" onClick={() => open('new')}>
          {t('staffAdmin.add')}
        </button>
      </div>
      {staff.isLoading ? (
        <Spinner />
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>{t('auth.name')}</th>
                <th>{t('auth.email')}</th>
                <th>{t('staffAdmin.roles')}</th>
                <th>{t('staffAdmin.permissions')}</th>
                <th>{t('common.status')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {staff.data?.map((s) => (
                <tr key={s.id}>
                  <td>{s.name}</td>
                  <td className="ltr">{s.email}</td>
                  <td>{s.roles.map((r) => t(`role.${r}`)).join(t('common.listSeparator'))}</td>
                  <td>{s.roles.includes('SUPER_ADMIN') ? t('staffAdmin.everything') : s.permissions.length}</td>
                  <td>
                    <StatusBadge status={s.status} group="userStatus" />
                  </td>
                  <td>
                    {!s.roles.includes('SUPER_ADMIN') && (
                      <div className="row" style={{ flexWrap: 'nowrap' }}>
                        <button className="btn sm" onClick={() => open(s)}>
                          {t('common.edit')}
                        </button>
                        <button className="btn sm" onClick={() => (setNewPw(''), setPwFor(s))}>
                          {t('staffAdmin.setPassword')}
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing && (
        <Modal title={editing === 'new' ? t('staffAdmin.add') : t('common.edit')} onClose={() => setEditing(null)} wide>
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            <div className="form-grid">
              <Field label={t('auth.name')}>
                <input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
              </Field>
              <Field label={t('auth.email')}>
                <input className="input ltr" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required />
              </Field>
              <Field label={t('auth.phone')}>
                <input className="input ltr" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
              </Field>
              {editing === 'new' ? (
                <Field label={t('auth.password')} hint={t('auth.passwordRule')}>
                  <input className="input" type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required minLength={8} autoComplete="new-password" />
                </Field>
              ) : (
                <Field label={t('common.status')}>
                  <select className="input" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
                    <option value="ACTIVE">{t('userStatus.ACTIVE')}</option>
                    <option value="DISABLED">{t('userStatus.DISABLED')}</option>
                  </select>
                </Field>
              )}
            </div>
            <fieldset className="panel flat">
              <legend>{t('staffAdmin.roles')}</legend>
              <div className="row">
                {['ADMIN', 'STAFF_SCANNER', 'STAFF_CLERK'].map((r) => (
                  <label key={r} className="check">
                    <input type="checkbox" checked={form.roles.includes(r)} onChange={() => setForm({ ...form, roles: toggle(form.roles, r) })} />
                    {t(`role.${r}`)}
                  </label>
                ))}
              </div>
              <p className="faint" style={{ marginBlockStart: '0.5rem' }}>
                {t('staffAdmin.rolesHint')}
              </p>
            </fieldset>
            {form.roles.includes('ADMIN') && (
              <fieldset className="panel flat">
                <legend>{t('staffAdmin.permissions')}</legend>
                {groups.map((g) => (
                  <div key={g} style={{ marginBlockEnd: '0.75rem' }}>
                    <strong>{t(`permGroup.${g}`)}</strong>
                    <div className="grid-2" style={{ gap: '0.35rem', marginBlockStart: '0.35rem' }}>
                      {perms.data
                        ?.filter((p) => p.group === g)
                        .map((p) => (
                          <label key={p.code} className="check">
                            <input type="checkbox" checked={form.permissions.includes(p.code)} onChange={() => setForm({ ...form, permissions: toggle(form.permissions, p.code) })} />
                            {localized(p, 'description')}
                          </label>
                        ))}
                    </div>
                  </div>
                ))}
              </fieldset>
            )}
            <ErrorBox error={error} />
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <button className="btn primary" disabled={!form.roles.length}>
                {t('common.save')}
              </button>
            </div>
          </form>
        </Modal>
      )}
      {pwFor && (
        <ConfirmDialog
          title={t('staffAdmin.setPasswordFor', { name: pwFor.name })}
          body={t('staffAdmin.setPasswordHint')}
          confirmLabel={t('common.save')}
          onClose={() => setPwFor(null)}
          onConfirm={async () => {
            await api.post(`/admin/staff/${pwFor.id}/password`, { password: newPw });
            toast.show(t('common.saved'), 'ok');
          }}
        >
          <Field label={t('auth.newPassword')} hint={t('auth.passwordRule')}>
            <input className="input" type="password" value={newPw} onChange={(e) => setNewPw(e.target.value)} minLength={8} autoComplete="new-password" />
          </Field>
        </ConfirmDialog>
      )}
    </>
  );
}

export { time };
