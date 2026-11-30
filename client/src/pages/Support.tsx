import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useAuth } from '../app/auth';
import { useToast } from '../app/toast';
import { Empty, ErrorBox, Field, Pagination, Spinner, StatusBadge } from '../components/ui';
import { api, qs } from '../lib/api';
import { dateTime } from '../lib/format';
import type { Paginated } from '../lib/types';

interface SupportTicket {
  id: string;
  number: string;
  category: string;
  status: 'NEW' | 'IN_PROGRESS' | 'RESOLVED';
  subject: string;
  createdAt: string;
  updatedAt: string;
  user?: { id: string; name: string; email: string | null; phone: string | null };
  messages?: { id: string; body: string; isStaff: boolean; createdAt: string; author: { name: string } }[];
  _count?: { messages: number };
}

export function SupportTable({ data, base }: { data: Paginated<SupportTicket>; base: string }) {
  const { t } = useTranslation();
  if (!data.items.length) return <Empty title={t('support.none')} />;
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th>{t('support.number')}</th>
            <th>{t('support.subject')}</th>
            <th>{t('support.category')}</th>
            {data.items[0]?.user && <th>{t('admin.customer')}</th>}
            <th>{t('common.updated')}</th>
            <th>{t('common.status')}</th>
          </tr>
        </thead>
        <tbody>
          {data.items.map((s) => (
            <tr key={s.id}>
              <td className="ltr">
                <Link to={`${base}/${s.id}`}>{s.number}</Link>
              </td>
              <td>{s.subject}</td>
              <td>{t(`supportCategory.${s.category}`)}</td>
              {s.user && <td>{s.user.name}</td>}
              <td>{dateTime(s.updatedAt)}</td>
              <td>
                <StatusBadge status={s.status} group="supportStatus" />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function SupportPage() {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const [page, setPage] = useState(1);
  const contact = useQuery({ queryKey: ['support-contact'], queryFn: () => api.get<{ whatsapp: { number: string; linkEn: string; linkAr: string } | null }>('/support/contact') });
  const tickets = useQuery({ queryKey: ['support', page], queryFn: () => api.get<Paginated<SupportTicket>>(`/support/tickets?page=${page}`), enabled: Boolean(user) });
  const wa = contact.data?.whatsapp;
  return (
    <main className="container stack" style={{ ['--space' as string]: '1.5rem' }}>
      <div className="page-head">
        <h1>{t('support.title')}</h1>
        {user && (
          <Link to="/support/new" className="btn primary">
            {t('support.newTicket')}
          </Link>
        )}
      </div>
      {wa && (
        <div className="panel row between">
          <div>
            <h3 style={{ margin: 0 }}>{t('support.whatsapp')}</h3>
            <span className="muted ltr">{wa.number}</span>
          </div>
          <a className="btn" href={i18n.language === 'ar' ? wa.linkAr : wa.linkEn} target="_blank" rel="noopener noreferrer">
            {t('support.openWhatsapp')}
          </a>
        </div>
      )}
      {!user ? (
        <div className="panel">
          <p>{t('support.loginToCreate')}</p>
          <Link to="/login" state={{ from: '/support' }} className="btn primary">
            {t('nav.login')}
          </Link>
        </div>
      ) : tickets.isLoading ? (
        <Spinner />
      ) : tickets.data ? (
        <>
          <SupportTable data={tickets.data} base="/support" />
          <Pagination page={page} totalPages={tickets.data.totalPages} onChange={setPage} />
        </>
      ) : (
        <ErrorBox error={tickets.error} />
      )}
    </main>
  );
}

export function NewSupportTicketPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const toast = useToast();
  const [form, setForm] = useState({ category: params.get('bookingId') ? 'BOOKING' : 'GENERAL', subject: '', message: '' });
  return (
    <main className="container">
      <form
        className="panel stack"
        style={{ maxWidth: 680 }}
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            const res = await api.post<SupportTicket>('/support/tickets', { ...form, bookingId: params.get('bookingId') ?? undefined });
            navigate(`/support/${res.id}`);
          } catch (err) {
            toast.error(err);
          }
        }}
      >
        <h1>{t('support.newTicket')}</h1>
        <Field label={t('support.category')}>
          <select className="input" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
            {['BOOKING', 'PAYMENT', 'GENERAL', 'OTHER'].map((c) => (
              <option key={c} value={c}>
                {t(`supportCategory.${c}`)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('support.subject')}>
          <input className="input" value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} required minLength={3} maxLength={200} />
        </Field>
        <Field label={t('support.message')}>
          <textarea className="input" value={form.message} onChange={(e) => setForm({ ...form, message: e.target.value })} required minLength={3} />
        </Field>
        <button className="btn primary">{t('support.send')}</button>
      </form>
    </main>
  );
}

export function SupportThread({ admin }: { admin?: boolean }) {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const qc = useQueryClient();
  const toast = useToast();
  const [message, setMessage] = useState('');
  const { data, isLoading, error } = useQuery({ queryKey: ['support-ticket', id], queryFn: () => api.get<SupportTicket>(`/support/tickets/${id}`) });
  if (isLoading) return <Spinner />;
  if (error || !data) return <ErrorBox error={error} />;
  const refresh = () => qc.invalidateQueries({ queryKey: ['support-ticket', id] });
  return (
    <div className="stack" style={{ maxWidth: 820 }}>
      <div className="page-head">
        <div>
          <h2 style={{ margin: 0 }}>{data.subject}</h2>
          <span className="muted">
            <span className="ltr">{data.number}</span> — {t(`supportCategory.${data.category}`)} {data.user && `— ${data.user.name}`}
          </span>
        </div>
        {admin ? (
          <select
            className="input"
            style={{ width: 'auto' }}
            value={data.status}
            onChange={async (e) => {
              try {
                await api.patch(`/support/tickets/${id}/status`, { status: e.target.value });
                void refresh();
              } catch (err) {
                toast.error(err);
              }
            }}
            aria-label={t('common.status')}
          >
            {['NEW', 'IN_PROGRESS', 'RESOLVED'].map((s) => (
              <option key={s} value={s}>
                {t(`supportStatus.${s}`)}
              </option>
            ))}
          </select>
        ) : (
          <StatusBadge status={data.status} group="supportStatus" />
        )}
      </div>
      {data.messages?.map((m) => (
        <div key={m.id} className="panel" style={{ borderInlineStart: m.isStaff ? '3px solid var(--curtain)' : '3px solid var(--rail)' }}>
          <div className="row between">
            <strong>{m.isStaff ? t('support.staffReply', { name: m.author.name }) : m.author.name}</strong>
            <small className="muted">{dateTime(m.createdAt)}</small>
          </div>
          <p style={{ whiteSpace: 'pre-wrap', margin: '0.5rem 0 0' }}>{m.body}</p>
        </div>
      ))}
      <form
        className="stack"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await api.post(`/support/tickets/${id}/messages`, { message });
            setMessage('');
            void refresh();
          } catch (err) {
            toast.error(err);
          }
        }}
      >
        <Field label={t('support.reply')}>
          <textarea className="input" value={message} onChange={(e) => setMessage(e.target.value)} required />
        </Field>
        <button className="btn primary">{t('support.send')}</button>
      </form>
    </div>
  );
}

export function SupportThreadPage() {
  return (
    <main className="container">
      <SupportThread />
    </main>
  );
}

export function AdminSupportPage() {
  const { t } = useTranslation();
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const { data, isLoading } = useQuery({ queryKey: ['admin-support', page, status, search], queryFn: () => api.get<Paginated<SupportTicket>>(`/support/admin/tickets${qs({ page, status, search })}`) });
  return (
    <>
      <div className="page-head">
        <h1>{t('admin.nav.support')}</h1>
        <div className="row">
          <input className="input" placeholder={t('common.search')} value={search} onChange={(e) => setSearch(e.target.value)} aria-label={t('common.search')} />
          <select className="input" value={status} onChange={(e) => setStatus(e.target.value)} aria-label={t('common.status')}>
            <option value="">{t('common.all')}</option>
            {['NEW', 'IN_PROGRESS', 'RESOLVED'].map((s) => (
              <option key={s} value={s}>
                {t(`supportStatus.${s}`)}
              </option>
            ))}
          </select>
        </div>
      </div>
      {isLoading || !data ? <Spinner /> : <SupportTable data={data} base="/admin/support" />}
      {data && <Pagination page={page} totalPages={data.totalPages} onChange={setPage} />}
    </>
  );
}
