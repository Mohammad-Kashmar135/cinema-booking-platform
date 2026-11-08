import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../app/auth';
import { useToast } from '../../app/toast';
import { ConfirmDialog, Empty, ErrorBox, Field, Modal, Pagination, Spinner, StatusBadge, Tabs } from '../../components/ui';
import { api, download, mediaUrl, qs } from '../../lib/api';
import { cinemaDay, dateTime, localized, money } from '../../lib/format';
import type { Paginated } from '../../lib/types';

// ───────────────────────── Reports ─────────────────────────

interface Overview {
  bookings: number;
  ticketsSold: number;
  grossSales: number;
  discounts: number;
  serviceFees: number;
  tax: number;
  collected: number;
  refunded: number;
  netRevenue: number;
  averageTicketPrice: number;
  occupancy: { showtimes: number; capacity: number; sold: number; rate: number };
}

function Bars({ rows }: { rows: { label: string; value: number; display: string; gold?: boolean }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <div className="bar-chart">
      {rows.map((r) => (
        <div key={r.label} className="bar">
          <span>{r.label}</span>
          <div className="track">
            <div className={`fill ${r.gold ? 'gold' : ''}`} style={{ width: `${(r.value / max) * 100}%` }} />
          </div>
          <span className="num">{r.display}</span>
        </div>
      ))}
    </div>
  );
}

export function ReportsPage() {
  const { t } = useTranslation();
  const toast = useToast();
  const [range, setRange] = useState(() => {
    const today = cinemaDay(new Date());
    return { from: cinemaDay(new Date(Date.now() - 30 * 86_400_000)), to: cinemaDay(new Date(Date.now() + 7 * 86_400_000)) || today };
  });
  const q = qs({ from: `${range.from}T00:00:00.000Z`, to: `${range.to}T23:59:59.999Z` });
  const overview = useQuery({ queryKey: ['rep-overview', q], queryFn: () => api.get<Overview>(`/reports/overview${q}`) });
  const movies = useQuery({ queryKey: ['rep-movies', q], queryFn: () => api.get<{ title: string; titleAr: string | null; tickets: number; revenue: number; bookings: number }[]>(`/reports/movies${q}`) });
  const showtimes = useQuery({ queryKey: ['rep-st', q], queryFn: () => api.get<{ showtimeId: string; startsAt: string; title: string; hall: string; sold: number; capacity: number; occupancy: number; revenue: number; status: string }[]>(`/reports/showtimes${q}`) });
  const payments = useQuery({ queryKey: ['rep-pay', q], queryFn: () => api.get<{ successful: { count: number; amount: number }; failed: { count: number; amount: number }; successRate: number; items: { method: string; status: string; count: number; amount: number }[] }>(`/reports/payments${q}`) });
  const levels = useQuery({ queryKey: ['rep-levels', q], queryFn: () => api.get<{ code: string; nameEn: string; nameAr: string; seats: number; capacity: number; sold: number; occupancy: number; revenue: number }[]>(`/reports/levels${q}`) });
  const exp = (type: string, format: 'xlsx' | 'pdf') => download(`/reports/export${qs({ type, format, from: `${range.from}T00:00:00.000Z`, to: `${range.to}T23:59:59.999Z` })}`, `report-${type}.${format}`).catch(toast.error);
  const ExportButtons = ({ type }: { type: string }) => (
    <div className="row">
      <button className="btn sm" onClick={() => exp(type, 'xlsx')}>
        {t('reports.excel')}
      </button>
      <button className="btn sm" onClick={() => exp(type, 'pdf')}>
        {t('reports.pdf')}
      </button>
    </div>
  );
  const o = overview.data;
  // Ground Floor and Balcony are merged across halls by level code.
  const levelTotals = Object.values(
    (levels.data ?? []).reduce<Record<string, { code: string; name: string; sold: number; capacity: number; revenue: number }>>((acc, l) => {
      const k = l.code;
      acc[k] ??= { code: k, name: localized(l, 'name'), sold: 0, capacity: 0, revenue: 0 };
      acc[k].sold += l.sold;
      acc[k].capacity += l.capacity;
      acc[k].revenue += l.revenue;
      return acc;
    }, {}),
  );

  return (
    <div className="stack" style={{ ['--space' as string]: '1.75rem' }}>
      <div className="page-head">
        <h1>{t('admin.nav.reports')}</h1>
        <div className="row">
          <Field label={t('fields.from')}>
            <input className="input" type="date" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} />
          </Field>
          <Field label={t('fields.to')}>
            <input className="input" type="date" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} />
          </Field>
        </div>
      </div>
      <section>
        <div className="section-head">
          <h2>{t('reports.overview')}</h2>
          <ExportButtons type="overview" />
        </div>
        {!o ? (
          <Spinner />
        ) : (
          <div className="grid-3">
            <div className="stat">
              <span>{t('reports.netRevenue')}</span>
              <b className="num">{money(o.netRevenue)}</b>
              <span>{t('reports.collectedRefunded', { collected: money(o.collected), refunded: money(o.refunded) })}</span>
            </div>
            <div className="stat">
              <span>{t('reports.grossSales')}</span>
              <b className="num">{money(o.grossSales)}</b>
              <span>{t('reports.discountsGiven', { amount: money(o.discounts) })}</span>
            </div>
            <div className="stat">
              <span>{t('reports.tickets')}</span>
              <b className="num">{o.ticketsSold}</b>
              <span>{t('reports.avgPrice', { amount: money(o.averageTicketPrice) })}</span>
            </div>
            <div className="stat">
              <span>{t('reports.occupancy')}</span>
              <b className="num">{o.occupancy.rate}%</b>
              <span>{t('reports.occupancyDetail', { sold: o.occupancy.sold, capacity: o.occupancy.capacity, showtimes: o.occupancy.showtimes })}</span>
            </div>
            <div className="stat">
              <span>{t('reports.bookings')}</span>
              <b className="num">{o.bookings}</b>
              <span>{t('reports.feesTax', { fees: money(o.serviceFees), tax: money(o.tax) })}</span>
            </div>
          </div>
        )}
      </section>
      <section>
        <div className="section-head">
          <h2>{t('reports.levels')}</h2>
          <ExportButtons type="levels" />
        </div>
        <div className="grid-2">
          <div className="panel">
            <h4>{t('reports.occupancy')}</h4>
            <Bars rows={levelTotals.map((l) => ({ label: l.name, value: l.capacity ? l.sold / l.capacity : 0, display: `${l.capacity ? Math.round((l.sold / l.capacity) * 1000) / 10 : 0}% (${l.sold})` }))} />
          </div>
          <div className="panel">
            <h4>{t('reports.ticketValue')}</h4>
            <Bars rows={levelTotals.map((l) => ({ label: l.name, value: l.revenue, display: money(l.revenue), gold: true }))} />
          </div>
        </div>
      </section>
      <section>
        <div className="section-head">
          <h2>{t('reports.byMovie')}</h2>
          <ExportButtons type="movies" />
        </div>
        {!movies.data?.length ? <p className="muted">{t('reports.noData')}</p> : <Bars rows={movies.data.map((m) => ({ label: localized({ title: m.title, titleAr: m.titleAr } as Record<string, unknown>, 'title') || m.title, value: m.revenue, display: `${money(m.revenue)} — ${t('reports.ticketsCount', { count: m.tickets })}` }))} />}
      </section>
      <section>
        <div className="section-head">
          <h2>{t('reports.payments')}</h2>
          <ExportButtons type="payments" />
        </div>
        {payments.data && (
          <div className="grid-3">
            <div className="stat">
              <span>{t('reports.successful')}</span>
              <b className="num">{payments.data.successful.count}</b>
              <span>{money(payments.data.successful.amount)}</span>
            </div>
            <div className="stat">
              <span>{t('reports.failed')}</span>
              <b className="num">{payments.data.failed.count}</b>
              <span>{money(payments.data.failed.amount)}</span>
            </div>
            <div className="stat">
              <span>{t('reports.successRate')}</span>
              <b className="num">{payments.data.successRate}%</b>
            </div>
          </div>
        )}
      </section>
      <section>
        <div className="section-head">
          <h2>{t('reports.byShowtime')}</h2>
          <ExportButtons type="showtimes" />
        </div>
        {!showtimes.data?.length ? (
          <p className="muted">{t('reports.noData')}</p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{t('booking.showtime')}</th>
                  <th>{t('booking.movie')}</th>
                  <th>{t('fields.hall')}</th>
                  <th>{t('reports.sold')}</th>
                  <th>{t('reports.occupancy')}</th>
                  <th>{t('reports.revenue')}</th>
                </tr>
              </thead>
              <tbody>
                {showtimes.data.map((s) => (
                  <tr key={s.showtimeId}>
                    <td>
                      {dateTime(s.startsAt)} {s.status === 'CANCELLED' && <StatusBadge status="CANCELLED" group="showtimeStatus" />}
                    </td>
                    <td>{s.title}</td>
                    <td>{s.hall}</td>
                    <td className="num">
                      {s.sold}/{s.capacity}
                    </td>
                    <td className="num">{s.occupancy}%</td>
                    <td className="num">{money(s.revenue)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

// ───────────────────────── Audit ─────────────────────────

interface AuditRow {
  id: string;
  action: string;
  entity: string;
  entityId: string | null;
  actorLabel: string | null;
  actor?: { name: string; email: string | null } | null;
  oldValues: unknown;
  newValues: unknown;
  reason: string | null;
  ip: string | null;
  device: string | null;
  createdAt: string;
}

export function AuditPage() {
  const { t } = useTranslation();
  const [filters, setFilters] = useState({ entity: '', action: '', entityId: '' });
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<AuditRow | null>(null);
  const { data, isLoading } = useQuery({ queryKey: ['audit', filters, page], queryFn: () => api.get<Paginated<AuditRow>>(`/audit-logs${qs({ ...filters, page, pageSize: 30 })}`) });
  return (
    <>
      <div className="page-head">
        <h1>{t('admin.nav.audit')}</h1>
        <div className="row">
          <input className="input" placeholder={t('audit.entity')} value={filters.entity} onChange={(e) => setFilters({ ...filters, entity: e.target.value })} aria-label={t('audit.entity')} />
          <input className="input" placeholder={t('audit.action')} value={filters.action} onChange={(e) => setFilters({ ...filters, action: e.target.value })} aria-label={t('audit.action')} />
          <input className="input ltr" placeholder={t('audit.entityId')} value={filters.entityId} onChange={(e) => setFilters({ ...filters, entityId: e.target.value })} aria-label={t('audit.entityId')} />
        </div>
      </div>
      <p className="muted">{t('audit.immutable')}</p>
      {isLoading || !data ? (
        <Spinner />
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>{t('common.date')}</th>
                <th>{t('audit.actor')}</th>
                <th>{t('audit.action')}</th>
                <th>{t('audit.entity')}</th>
                <th>{t('common.reason')}</th>
                <th>IP</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data.items.map((a) => (
                <tr key={a.id}>
                  <td>{dateTime(a.createdAt)}</td>
                  <td>{a.actor?.name ?? a.actorLabel ?? t('audit.system')}</td>
                  <td className="ltr">{a.action}</td>
                  <td className="ltr">
                    {a.entity} <small className="faint">{a.entityId?.slice(0, 12)}</small>
                  </td>
                  <td>{a.reason}</td>
                  <td className="ltr">{a.ip}</td>
                  <td>
                    <button className="btn sm" onClick={() => setOpen(a)}>
                      {t('audit.details')}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data && <Pagination page={page} totalPages={data.totalPages} onChange={setPage} />}
      {open && (
        <Modal title={open.action} onClose={() => setOpen(null)} wide>
          <dl className="kv">
            <dt>{t('audit.device')}</dt>
            <dd className="ltr">{open.device ?? '—'}</dd>
          </dl>
          <div className="grid-2" style={{ marginBlockStart: '1rem' }}>
            <div>
              <h4>{t('audit.old')}</h4>
              <pre className="panel ltr" style={{ overflow: 'auto', fontSize: 12, maxHeight: 360 }}>
                {JSON.stringify(open.oldValues, null, 2)}
              </pre>
            </div>
            <div>
              <h4>{t('audit.new')}</h4>
              <pre className="panel ltr" style={{ overflow: 'auto', fontSize: 12, maxHeight: 360 }}>
                {JSON.stringify(open.newValues, null, 2)}
              </pre>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}

// ───────────────────────── Settings ─────────────────────────

type Settings = Record<string, Record<string, unknown>>;

interface SettingsField {
  key: string;
  type: 'text' | 'number' | 'textarea' | 'checkbox' | 'fee' | 'password' | 'select';
  options?: string[];
}

const SETTINGS_SCHEMA: Record<string, SettingsField[]> = {
  cinema: [
    { key: 'nameEn', type: 'text' },
    { key: 'nameAr', type: 'text' },
    { key: 'addressEn', type: 'text' },
    { key: 'addressAr', type: 'text' },
    { key: 'phone', type: 'text' },
    { key: 'email', type: 'text' },
    { key: 'operatingHoursEn', type: 'text' },
    { key: 'operatingHoursAr', type: 'text' },
  ],
  whatsapp: [
    { key: 'enabled', type: 'checkbox' },
    { key: 'number', type: 'text' },
    { key: 'messageEn', type: 'textarea' },
    { key: 'messageAr', type: 'textarea' },
  ],
  fees: [
    { key: 'serviceFee', type: 'fee' },
    { key: 'tax', type: 'fee' },
  ],
  booking: [
    { key: 'holdMinutes', type: 'number' },
    { key: 'inCinemaHoldMinutes', type: 'number' },
    { key: 'maxSeatsPerBooking', type: 'number' },
    { key: 'bookingCutoffMinutes', type: 'number' },
    { key: 'defaultCleaningBufferMinutes', type: 'number' },
    { key: 'ticketPolicyEn', type: 'textarea' },
    { key: 'ticketPolicyAr', type: 'textarea' },
  ],
  security: [
    { key: 'otpExpiryMinutes', type: 'number' },
    { key: 'otpMaxAttempts', type: 'number' },
    { key: 'otpResendCooldownSeconds', type: 'number' },
  ],
  notifications: [{ key: 'reminderHoursBefore', type: 'number' }],
  backups: [{ key: 'retentionCount', type: 'number' }],
  communications: [
    { key: 'smtpHost', type: 'text' },
    { key: 'smtpPort', type: 'number' },
    { key: 'smtpSecure', type: 'checkbox' },
    { key: 'smtpUser', type: 'text' },
    { key: 'smtpPass', type: 'password' },
    { key: 'smtpFrom', type: 'text' },
  ],
  smsGateway: [
    { key: 'provider', type: 'select', options: ['MOCK', 'HTTP', 'TWILIO'] },
    { key: 'httpUrl', type: 'text' },
    { key: 'httpToken', type: 'password' },
    { key: 'sender', type: 'text' },
    { key: 'twilioAccountSid', type: 'text' },
    { key: 'twilioAuthToken', type: 'password' },
    { key: 'twilioFromNumber', type: 'text' },
  ],
};

const SECRET_MASK = '••••••••';

/** Connection-status pill for Communications / SMS Gateway, backed by a live server check. */
function ConnectionStatus({ group }: { group: 'communications' | 'smsGateway' }) {
  const { t } = useTranslation();
  const statusUrl = group === 'communications' ? '/settings/communications/status' : '/settings/sms-gateway/status';
  const { data, isLoading, refetch, isFetching } = useQuery({
    queryKey: ['settings-status', group],
    queryFn: () => api.get<{ configured: boolean; ok: boolean; error?: string }>(statusUrl),
  });
  return (
    <div className="row" style={{ alignItems: 'center' }}>
      {isLoading ? (
        <Spinner />
      ) : (
        <span className={`badge ${data?.ok ? 'ok' : data?.configured ? 'danger' : ''}`}>
          {data?.ok ? '✅ ' + t('settings.status.connected') : data?.configured ? '❌ ' + t('settings.status.failing') : '❌ ' + t('settings.status.notConfigured')}
        </span>
      )}
      {data?.error && <small className="faint">{data.error}</small>}
      <button type="button" className="btn sm" disabled={isFetching} onClick={() => void refetch()}>
        {t('settings.status.recheck')}
      </button>
    </div>
  );
}

/** "Send Test Email" / "Send Test SMS" control used below the Communications / SMS Gateway forms. */
function TestSendControl({ group }: { group: 'communications' | 'smsGateway' }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState(false);
  const isEmail = group === 'communications';
  const send = async () => {
    setBusy(true);
    try {
      const url = isEmail ? '/settings/communications/test-email' : '/settings/sms-gateway/test-sms';
      const body = isEmail ? (to ? { to } : {}) : { to };
      const r = await api.post<{ delivered: boolean; mock: boolean; error?: string }>(url, body);
      if (r.delivered) toast.show(r.mock ? t('settings.status.testMock') : t('settings.status.testSent'), 'ok');
      else toast.show(r.error || t('settings.status.testFailed'), 'error');
    } catch (err) {
      toast.error(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="panel flat row" style={{ alignItems: 'center' }}>
      <input
        className={`input ${isEmail ? 'ltr' : ''}`}
        style={{ flex: 1 }}
        type={isEmail ? 'email' : 'tel'}
        placeholder={isEmail ? t('settings.status.testEmailPlaceholder') : t('settings.status.testPhonePlaceholder')}
        value={to}
        onChange={(e) => setTo(e.target.value)}
        aria-label={isEmail ? t('settings.status.sendTestEmail') : t('settings.status.sendTestSms')}
      />
      <button type="button" className="btn" disabled={busy || (!isEmail && !to)} onClick={send}>
        {busy ? t('backups.working') : isEmail ? t('settings.status.sendTestEmail') : t('settings.status.sendTestSms')}
      </button>
    </div>
  );
}

function SettingsGroupForm({ group, value }: { group: string; value: Record<string, unknown> }) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const [draft, setDraft] = useState<Record<string, unknown>>(value);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<unknown>(null);
  const set = (k: string, v: unknown) => setDraft({ ...draft, [k]: v });
  return (
    <form
      className="panel stack"
      onSubmit={async (e) => {
        e.preventDefault();
        setError(null);
        try {
          await api.patch(`/settings/${group}`, { value: draft, reason: reason || undefined });
          toast.show(t('common.saved'), 'ok');
          setReason('');
          void qc.invalidateQueries({ queryKey: ['settings'] });
        } catch (err) {
          setError(err);
        }
      }}
    >
      <div className="form-grid">
        {SETTINGS_SCHEMA[group].map((f) => {
          const label = t(`settings.${group}.${f.key}`);
          if (f.type === 'checkbox')
            return (
              <label key={f.key} className="check span-all">
                <input type="checkbox" checked={Boolean(draft[f.key])} onChange={(e) => set(f.key, e.target.checked)} />
                {label}
              </label>
            );
          if (f.type === 'fee') {
            const fee = (draft[f.key] ?? {}) as { enabled: boolean; type: string; value: number };
            return (
              <fieldset key={f.key} className="panel flat span-all">
                <legend>{label}</legend>
                <div className="form-grid">
                  <label className="check">
                    <input type="checkbox" checked={fee.enabled} onChange={(e) => set(f.key, { ...fee, enabled: e.target.checked })} />
                    {t('fields.active')}
                  </label>
                  <Field label={t('fields.discountType')}>
                    <select className="input" value={fee.type} onChange={(e) => set(f.key, { ...fee, type: e.target.value })}>
                      <option value="FIXED">{t('feeType.FIXED')}</option>
                      <option value="PERCENTAGE">{t('feeType.PERCENTAGE')}</option>
                    </select>
                  </Field>
                  <Field label={t('fields.value')}>
                    <input className="input" type="number" step={fee.type === 'PERCENTAGE' ? '0.1' : '1'} min={0} value={fee.value} onChange={(e) => set(f.key, { ...fee, value: Number(e.target.value) })} />
                  </Field>
                </div>
              </fieldset>
            );
          }
          if (f.type === 'select')
            return (
              <Field key={f.key} label={label}>
                <select className="input" value={String(draft[f.key] ?? '')} onChange={(e) => set(f.key, e.target.value)}>
                  {(f.options ?? []).map((o) => (
                    <option key={o} value={o}>
                      {t(`settings.${group}.options.${f.key}.${o}`, o)}
                    </option>
                  ))}
                </select>
              </Field>
            );
          if (f.type === 'password')
            return (
              <Field key={f.key} label={label}>
                <input className="input ltr" type="password" autoComplete="new-password" value={String(draft[f.key] ?? '')} onChange={(e) => set(f.key, e.target.value)} placeholder={SECRET_MASK} />
              </Field>
            );
          return (
            <Field key={f.key} label={label} className={f.type === 'textarea' ? 'span-all' : ''}>
              {f.type === 'textarea' ? (
                <textarea className="input" value={String(draft[f.key] ?? '')} onChange={(e) => set(f.key, e.target.value)} dir="auto" />
              ) : (
                <input className="input" type={f.type === 'number' ? 'number' : 'text'} value={String(draft[f.key] ?? '')} onChange={(e) => set(f.key, f.type === 'number' ? Number(e.target.value) : e.target.value)} dir="auto" />
              )}
            </Field>
          );
        })}
      </div>
      <Field label={t('settings.changeReason')}>
        <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
      <ErrorBox error={error} />
      <div>
        <button className="btn primary">{t('common.save')}</button>
      </div>
    </form>
  );
}

export function SettingsPage() {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ['settings', 'all'], queryFn: () => api.get<Settings>('/settings') });
  const groups = Object.keys(SETTINGS_SCHEMA);
  const [group, setGroup] = useState(groups[0]);
  if (isLoading || !data) return <Spinner />;
  const logo = data.cinema.logoUrl as string | null;
  return (
    <>
      <h1>{t('admin.nav.settings')}</h1>
      <p className="muted">{t('settings.currencyNote')}</p>
      <Tabs value={group} onChange={setGroup} tabs={groups.map((g) => ({ id: g, label: t(`settings.groups.${g}`) }))} />
      {(group === 'communications' || group === 'smsGateway') && (
        <div className="stack" style={{ marginBlockEnd: '1rem' }}>
          <ConnectionStatus group={group} />
        </div>
      )}
      {group === 'cinema' && (
        <div className="row" style={{ marginBlockEnd: '1rem' }}>
          {logo && <img src={mediaUrl(logo)} alt="" style={{ width: 56, height: 56, borderRadius: 10, objectFit: 'cover' }} />}
          <label className="btn">
            {t('settings.uploadLogo')}
            <input
              type="file"
              hidden
              accept="image/png,image/jpeg,image/webp"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                const fd = new FormData();
                fd.append('file', f);
                try {
                  await api.post('/settings/logo', fd);
                  void qc.invalidateQueries({ queryKey: ['settings'] });
                } catch (err) {
                  toast.error(err);
                }
              }}
            />
          </label>
        </div>
      )}
      <SettingsGroupForm key={group} group={group} value={data[group]} />
      {(group === 'communications' || group === 'smsGateway') && <TestSendControl group={group} />}
    </>
  );
}

// ───────────────────────── Backups ─────────────────────────

interface BackupRow {
  id: string;
  filename: string;
  kind: 'MANUAL' | 'PRE_RESTORE';
  status: string;
  sizeBytes: number | null;
  checksum: string | null;
  error: string | null;
  createdAt: string;
  createdBy?: { name: string } | null;
  restores: { id: string; status: string; startedAt: string }[];
}

export function BackupsPage() {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const { can } = useAuth();
  const { data, isLoading } = useQuery({ queryKey: ['backups'], queryFn: () => api.get<BackupRow[]>('/backups') });
  const [busy, setBusy] = useState(false);
  const [restoring, setRestoring] = useState<BackupRow | null>(null);
  const [confirmText, setConfirmText] = useState('');
  const refresh = () => void qc.invalidateQueries({ queryKey: ['backups'] });
  return (
    <>
      <div className="page-head">
        <h1>{t('admin.nav.backups')}</h1>
        <button
          className="btn primary"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await api.post('/backups');
              toast.show(t('backups.created'), 'ok');
            } catch (e) {
              toast.error(e);
            } finally {
              setBusy(false);
              refresh();
            }
          }}
        >
          {busy ? t('backups.working') : t('backups.create')}
        </button>
      </div>
      <p className="muted">{t('backups.hint')}</p>
      {isLoading ? (
        <Spinner />
      ) : !data?.length ? (
        <Empty title={t('backups.none')} />
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>{t('common.date')}</th>
                <th>{t('backups.file')}</th>
                <th>{t('backups.kind')}</th>
                <th>{t('backups.size')}</th>
                <th>{t('common.status')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data.map((b) => (
                <tr key={b.id}>
                  <td>{dateTime(b.createdAt)}</td>
                  <td className="ltr">
                    <small>{b.filename}</small>
                  </td>
                  <td>{t(`backupKind.${b.kind}`)}</td>
                  <td className="num">{b.sizeBytes ? `${(b.sizeBytes / 1024 / 1024).toFixed(2)} MB` : '—'}</td>
                  <td>
                    <StatusBadge status={b.status} group="backupStatus" />
                    {b.error && <small className="faint" style={{ display: 'block' }}>{b.error.slice(0, 80)}</small>}
                  </td>
                  <td>
                    {b.status === 'COMPLETED' && (
                      <div className="row" style={{ flexWrap: 'nowrap' }}>
                        <button className="btn sm" onClick={() => download(`/backups/${b.id}/download`, b.filename).catch(toast.error)}>
                          {t('backups.download')}
                        </button>
                        {can('backups.restore') && (
                          <button className="btn sm danger" onClick={() => (setConfirmText(''), setRestoring(b))}>
                            {t('backups.restore')}
                          </button>
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {restoring && (
        <ConfirmDialog
          title={t('backups.restoreTitle')}
          body={t('backups.restoreBody', { date: dateTime(restoring.createdAt) })}
          confirmLabel={t('backups.restore')}
          danger
          onClose={() => setRestoring(null)}
          onConfirm={async () => {
            if (confirmText !== 'RESTORE') throw new Error(t('backups.typeRestore'));
            const r = await api.post<{ success: boolean; preRestoreBackup: string }>(`/backups/${restoring.id}/restore`, { confirm: 'RESTORE' });
            toast.show(r.success ? t('backups.restored', { file: r.preRestoreBackup }) : t('backups.verifyFailed'), r.success ? 'ok' : 'error');
            refresh();
          }}
        >
          <Field label={t('backups.typeRestore')}>
            <input className="input ltr" value={confirmText} onChange={(e) => setConfirmText(e.target.value)} />
          </Field>
        </ConfirmDialog>
      )}
    </>
  );
}

// ───────────────────────── Notifications (Super Admin) ─────────────────────────

interface Template {
  id: string;
  type: string;
  channel: 'EMAIL' | 'IN_APP';
  subjectEn: string;
  subjectAr: string;
  bodyEn: string;
  bodyAr: string;
}
interface TypeConfig {
  type: string;
  enabled: boolean;
  channels: string[];
}

export function NotificationsAdminPage() {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const [tab, setTab] = useState<'templates' | 'logs'>('templates');
  const { data, isLoading } = useQuery({ queryKey: ['notif-admin'], queryFn: () => api.get<{ templates: Template[]; configs: TypeConfig[]; variables: Record<string, string[]>; smtpConfigured: boolean }>('/notifications/admin/templates') });
  const [editing, setEditing] = useState<Template | null>(null);
  const [preview, setPreview] = useState<{ subject: string; html: string } | null>(null);
  const [testTo, setTestTo] = useState('');
  const [lang, setLang] = useState<'ar' | 'en'>('ar');
  const [logPage, setLogPage] = useState(1);
  const logs = useQuery({
    queryKey: ['notif-logs', logPage],
    queryFn: () => api.get<Paginated<{ id: string; type: string; channel: string; recipient: string; subject: string | null; status: string; error: string | null; createdAt: string }>>(`/notifications/admin/deliveries?page=${logPage}`),
    enabled: tab === 'logs',
  });
  const refresh = () => void qc.invalidateQueries({ queryKey: ['notif-admin'] });
  if (isLoading || !data) return <Spinner />;

  return (
    <>
      <div className="page-head">
        <h1>{t('admin.nav.notifications')}</h1>
        <button
          className="btn"
          onClick={async () => {
            await api.post('/notifications/admin/templates/restore').catch(toast.error);
            refresh();
            toast.show(t('notifAdmin.restored'), 'ok');
          }}
        >
          {t('notifAdmin.restoreAll')}
        </button>
      </div>
      <p className="muted">{data.smtpConfigured ? t('notifAdmin.smtpOn') : t('notifAdmin.smtpOff')}</p>
      <Tabs value={tab} onChange={setTab} tabs={[{ id: 'templates', label: t('notifAdmin.templates') }, { id: 'logs', label: t('notifAdmin.logs') }]} />
      {tab === 'templates' ? (
        <div className="stack">
          {data.configs
            .filter((c) => c.type !== 'OTP_CODE')
            .map((c) => (
              <section key={c.type} className="panel stack" style={{ ['--space' as string]: '0.6rem' }}>
                <div className="row between">
                  <h3 style={{ margin: 0 }}>{t(`notifType.${c.type}`)}</h3>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={c.enabled}
                      onChange={async (e) => {
                        await api.patch(`/notifications/admin/types/${c.type}`, { enabled: e.target.checked }).catch(toast.error);
                        refresh();
                      }}
                    />
                    {t('fields.active')}
                  </label>
                </div>
                <div className="row">
                  {['IN_APP', 'EMAIL'].map((ch) => (
                    <label key={ch} className="check">
                      <input
                        type="checkbox"
                        checked={c.channels.includes(ch)}
                        onChange={async (e) => {
                          const channels = e.target.checked ? [...c.channels, ch] : c.channels.filter((x) => x !== ch);
                          await api.patch(`/notifications/admin/types/${c.type}`, { channels }).catch(toast.error);
                          refresh();
                        }}
                      />
                      {t(`channel.${ch}`)}
                    </label>
                  ))}
                  {data.templates
                    .filter((tpl) => tpl.type === c.type)
                    .map((tpl) => (
                      <button key={tpl.id} className="btn sm" onClick={() => setEditing(tpl)}>
                        {t('notifAdmin.editTemplate', { channel: t(`channel.${tpl.channel}`) })}
                      </button>
                    ))}
                </div>
                <small className="faint ltr">{(data.variables[c.type] ?? []).concat(['name', 'cinema', 'link']).map((v) => `{{${v}}}`).join(' ')}</small>
              </section>
            ))}
        </div>
      ) : logs.data ? (
        <>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{t('common.date')}</th>
                  <th>{t('notifAdmin.type')}</th>
                  <th>{t('notifAdmin.channel')}</th>
                  <th>{t('notifAdmin.recipient')}</th>
                  <th>{t('notifAdmin.subject')}</th>
                  <th>{t('common.status')}</th>
                </tr>
              </thead>
              <tbody>
                {logs.data.items.map((l) => (
                  <tr key={l.id}>
                    <td>{dateTime(l.createdAt)}</td>
                    <td>{t(`notifType.${l.type}`)}</td>
                    <td>{t(`channel.${l.channel}`)}</td>
                    <td className="ltr">{l.recipient}</td>
                    <td>{l.subject}</td>
                    <td>
                      <StatusBadge status={l.status} group="deliveryStatus" />
                      {l.error && <small className="faint" style={{ display: 'block' }}>{l.error}</small>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination page={logPage} totalPages={logs.data.totalPages} onChange={setLogPage} />
        </>
      ) : (
        <Spinner />
      )}
      {editing && (
        <Modal title={`${t(`notifType.${editing.type}`)} — ${t(`channel.${editing.channel}`)}`} onClose={() => (setEditing(null), setPreview(null))} wide>
          <form
            className="stack"
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await api.put(`/notifications/admin/templates/${editing.type}/${editing.channel}`, { subjectEn: editing.subjectEn, subjectAr: editing.subjectAr, bodyEn: editing.bodyEn, bodyAr: editing.bodyAr });
                toast.show(t('common.saved'), 'ok');
                refresh();
              } catch (err) {
                toast.error(err);
              }
            }}
          >
            <div className="form-grid">
              <Field label={t('notifAdmin.subjectEn')}>
                <input className="input" value={editing.subjectEn} onChange={(e) => setEditing({ ...editing, subjectEn: e.target.value })} dir="ltr" />
              </Field>
              <Field label={t('notifAdmin.subjectAr')}>
                <input className="input" value={editing.subjectAr} onChange={(e) => setEditing({ ...editing, subjectAr: e.target.value })} dir="rtl" />
              </Field>
              <Field label={t('notifAdmin.bodyEn')} className="span-all">
                <textarea className="input" value={editing.bodyEn} onChange={(e) => setEditing({ ...editing, bodyEn: e.target.value })} dir="ltr" />
              </Field>
              <Field label={t('notifAdmin.bodyAr')} className="span-all">
                <textarea className="input" value={editing.bodyAr} onChange={(e) => setEditing({ ...editing, bodyAr: e.target.value })} dir="rtl" />
              </Field>
            </div>
            <div className="row">
              <select className="input" style={{ width: 'auto' }} value={lang} onChange={(e) => setLang(e.target.value as 'ar' | 'en')} aria-label={t('notifAdmin.previewLang')}>
                <option value="ar">العربية</option>
                <option value="en">English</option>
              </select>
              <button
                type="button"
                className="btn"
                onClick={async () =>
                  setPreview(
                    await api.post(`/notifications/admin/templates/${editing.type}/preview`, {
                      lang,
                      channel: editing.channel,
                      subject: lang === 'ar' ? editing.subjectAr : editing.subjectEn,
                      body: lang === 'ar' ? editing.bodyAr : editing.bodyEn,
                    }),
                  )
                }
              >
                {t('notifAdmin.preview')}
              </button>
              <button type="button" className="btn ghost" onClick={async () => (await api.post(`/notifications/admin/templates/${editing.type}/restore`).catch(toast.error), refresh(), setEditing(null))}>
                {t('notifAdmin.restoreDefault')}
              </button>
              <button className="btn primary">{t('common.save')}</button>
            </div>
            {editing.channel === 'EMAIL' && (
              <div className="row">
                <input className="input ltr" style={{ flex: 1 }} type="email" placeholder="qa@example.com" value={testTo} onChange={(e) => setTestTo(e.target.value)} aria-label={t('notifAdmin.testTo')} />
                <button
                  type="button"
                  className="btn"
                  disabled={!testTo}
                  onClick={async () => {
                    try {
                      const r = await api.post<{ delivered: boolean; mock: boolean }>(`/notifications/admin/templates/${editing.type}/test`, { lang, to: testTo });
                      toast.show(r.delivered ? (r.mock ? t('notifAdmin.testMock') : t('notifAdmin.testSent')) : t('notifAdmin.testFailed'), r.delivered ? 'ok' : 'error');
                    } catch (err) {
                      toast.error(err);
                    }
                  }}
                >
                  {t('notifAdmin.sendTest')}
                </button>
              </div>
            )}
            {preview && (
              <div className="stack">
                <strong>{preview.subject}</strong>
                <iframe title={t('notifAdmin.preview')} sandbox="" srcDoc={preview.html} style={{ width: '100%', height: 360, border: '1px solid var(--rail)', borderRadius: 8, background: '#fff' }} />
              </div>
            )}
          </form>
        </Modal>
      )}
    </>
  );
}
