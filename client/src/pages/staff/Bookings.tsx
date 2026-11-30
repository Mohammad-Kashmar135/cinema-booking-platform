import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';
import { useAuth } from '../../app/auth';
import { useToast } from '../../app/toast';
import { ConfirmDialog, Empty, ErrorBox, Field, Modal, Pagination, Spinner, StatusBadge } from '../../components/ui';
import { api, download, qs } from '../../lib/api';
import { dateTime, money, movieTitle } from '../../lib/format';
import type { Booking, Paginated, Ticket } from '../../lib/types';
import { TicketCard } from '../Account';
import { PriceLines } from '../Booking';

export function BookingSearch({ base }: { base: string }) {
  const { t } = useTranslation();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const { data, isLoading, error } = useQuery({
    queryKey: ['booking-search', search, status, page],
    queryFn: () => api.get<Paginated<Booking & { createdBy?: { name: string } }>>(`/bookings${qs({ search, status, page })}`),
  });
  return (
    <>
      <div className="row" style={{ marginBlockEnd: '1rem' }}>
        <input className="input" style={{ flex: 1, minWidth: 240 }} placeholder={t('bookingsAdmin.searchHint')} value={search} onChange={(e) => (setSearch(e.target.value), setPage(1))} aria-label={t('common.search')} />
        <select className="input" style={{ width: 'auto' }} value={status} onChange={(e) => (setStatus(e.target.value), setPage(1))} aria-label={t('common.status')}>
          <option value="">{t('common.all')}</option>
          {['CONFIRMED', 'PENDING_PAYMENT', 'CANCELLED', 'EXPIRED'].map((s) => (
            <option key={s} value={s}>
              {t(`bookingStatus.${s}`)}
            </option>
          ))}
        </select>
      </div>
      {isLoading ? (
        <Spinner />
      ) : error ? (
        <ErrorBox error={error} />
      ) : !data?.items.length ? (
        <Empty title={t('bookingsAdmin.none')} />
      ) : (
        <>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{t('booking.number')}</th>
                  <th>{t('admin.customer')}</th>
                  <th>{t('booking.movie')}</th>
                  <th>{t('booking.showtime')}</th>
                  <th>{t('booking.seats')}</th>
                  <th>{t('checkout.total')}</th>
                  <th>{t('bookingsAdmin.source')}</th>
                  <th>{t('common.status')}</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((b) => (
                  <tr key={b.id}>
                    <td className="ltr">
                      <Link to={`${base}/${b.id}`}>{b.bookingNumber}</Link>
                    </td>
                    <td>
                      {b.customerName}
                      <br />
                      <small className="faint ltr">{b.customerPhone ?? b.customerEmail}</small>
                    </td>
                    <td>{movieTitle(b.showtime.movie)}</td>
                    <td>{dateTime(b.showtime.startsAt)}</td>
                    <td className="ltr">{b.seats.filter((s) => s.status === 'SOLD' || s.status === 'HELD').map((s) => s.seatLabel).join(', ')}</td>
                    <td className="num">{money(b.total)}</td>
                    <td>{t(`bookingSource.${b.source}`)}</td>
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
      )}
    </>
  );
}

export function StaffBookingsPage() {
  const { t } = useTranslation();
  return (
    <main className="container">
      <h1>{t('bookingsAdmin.title')}</h1>
      <BookingSearch base="/staff/bookings" />
    </main>
  );
}

/** Booking operations: cancellation with refund, corrections, seat moves and ticket resends — each gated by permission. */
export function BookingAdminDetail() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const { can } = useAuth();
  const toast = useToast();
  const qc = useQueryClient();
  const booking = useQuery({ queryKey: ['booking', id], queryFn: () => api.get<Booking>(`/bookings/${id}`) });
  const tickets = useQuery({ queryKey: ['tickets', id], queryFn: () => api.get<Ticket[]>(`/tickets/booking/${id}`), enabled: Boolean(booking.data && booking.data.status !== 'PENDING_PAYMENT') });
  const [dialog, setDialog] = useState<null | 'cancel' | 'correct' | 'move' | 'resend'>(null);
  const [cancelForm, setCancelForm] = useState({ refundDestination: 'ORIGINAL_METHOD', refundAmount: '' });
  const [correct, setCorrect] = useState({ customerName: '', customerPhone: '', customerEmail: '' });
  const [move, setMove] = useState({ bookingSeatId: '', toLabel: '' });

  if (booking.isLoading) return <Spinner />;
  if (booking.error || !booking.data) return <ErrorBox error={booking.error} />;
  const b = booking.data;
  const refresh = () => qc.invalidateQueries({ queryKey: ['booking', id] }).then(() => qc.invalidateQueries({ queryKey: ['tickets', id] }));
  const refundable = (b.payments ?? []).reduce((s, p) => s + (['SUCCEEDED', 'PARTIALLY_REFUNDED'].includes(p.status) ? p.amount - p.refundedAmount : 0), 0);

  return (
    <div className="stack" style={{ ['--space' as string]: '1.25rem' }}>
      <div className="page-head">
        <div>
          <h1 className="ltr" style={{ margin: 0, direction: 'ltr', unicodeBidi: 'isolate' }}>
            {b.bookingNumber}
          </h1>
          <span className="muted">
            {movieTitle(b.showtime.movie)} — {dateTime(b.showtime.startsAt)}
          </span>
        </div>
        <div className="row no-print">
          <StatusBadge status={b.status} group="bookingStatus" />
          {b.status === 'CONFIRMED' && (
            <>
              <button className="btn" onClick={() => window.print()}>
                {t('ticket.print')}
              </button>
              <button className="btn" onClick={() => download(`/tickets/booking/${id}/pdf`, `tickets-${b.bookingNumber}.pdf`).catch(toast.error)}>
                {t('ticket.downloadPdf')}
              </button>
              {can('bookings.manage') && (
                <>
                  <button className="btn" onClick={() => setDialog('resend')}>
                    {t('bookingsAdmin.resend')}
                  </button>
                  <button className="btn" onClick={() => (setCorrect({ customerName: b.customerName, customerPhone: b.customerPhone ?? '', customerEmail: b.customerEmail ?? '' }), setDialog('correct'))}>
                    {t('bookingsAdmin.correct')}
                  </button>
                  <button className="btn" onClick={() => setDialog('move')}>
                    {t('bookingsAdmin.moveSeat')}
                  </button>
                </>
              )}
              {can('bookings.cancel') && (
                <button className="btn danger" onClick={() => setDialog('cancel')}>
                  {t('bookingsAdmin.cancel')}
                </button>
              )}
            </>
          )}
        </div>
      </div>
      <div className="grid-2 no-print">
        <section className="panel">
          <h3>{t('admin.customer')}</h3>
          <dl className="kv">
            <dt>{t('auth.name')}</dt>
            <dd>{b.customerName}</dd>
            <dt>{t('auth.phone')}</dt>
            <dd className="ltr">{b.customerPhone ?? '—'}</dd>
            <dt>{t('auth.email')}</dt>
            <dd className="ltr">{b.customerEmail ?? '—'}</dd>
            <dt>{t('bookingsAdmin.source')}</dt>
            <dd>
              {t(`bookingSource.${b.source}`)} {b.createdBy && `— ${b.createdBy.name}`}
            </dd>
            <dt>{t('common.created')}</dt>
            <dd>{dateTime(b.createdAt)}</dd>
            {b.cancelledAt && (
              <>
                <dt>{t('bookingsAdmin.cancelled')}</dt>
                <dd>
                  {dateTime(b.cancelledAt)} — {t(`cancelSource.${b.cancelSource}`)} — {b.cancelledBy?.name}
                  <br />
                  {b.cancelReason}
                </dd>
              </>
            )}
          </dl>
        </section>
        <section className="panel summary" style={{ position: 'static' }}>
          <h3>{t('booking.payment')}</h3>
          <PriceLines q={b} />
          {(b.payments ?? []).map((p) => (
            <div key={p.id} style={{ marginBlockStart: '0.75rem' }}>
              <div className="row between">
                <span>
                  {t(`payment.${p.method}`)} — <span className="num">{money(p.amount)}</span>
                  {p.externalRef && <small className="faint ltr"> {p.externalRef}</small>}
                </span>
                <StatusBadge status={p.status} group="paymentStatus" />
              </div>
              {p.refunds?.map((r) => (
                <small key={r.id} className="muted" style={{ display: 'block' }}>
                  {t('bookingsAdmin.refundLine', { amount: money(r.amount), destination: t(`refundDestination.${r.destination}`), date: dateTime(r.createdAt) })}
                </small>
              ))}
            </div>
          ))}
        </section>
      </div>
      {tickets.data && (
        <div className="grid-2">
          {tickets.data.map((tk) => (
            <TicketCard key={tk.id} ticket={tk} />
          ))}
        </div>
      )}

      {dialog === 'cancel' && (
        <ConfirmDialog
          title={t('bookingsAdmin.cancelTitle')}
          body={t('bookingsAdmin.cancelBody', { amount: money(refundable) })}
          confirmLabel={t('bookingsAdmin.cancel')}
          danger
          requireReason
          onClose={() => setDialog(null)}
          onConfirm={async (reason) => {
            await api.post(`/bookings/${id}/cancel`, {
              reason,
              refundDestination: cancelForm.refundDestination,
              refundAmount: cancelForm.refundAmount ? Number(cancelForm.refundAmount) : undefined,
            });
            toast.show(t('bookingsAdmin.cancelledToast'), 'ok');
            await refresh();
          }}
        >
          <Field label={t('bookingsAdmin.refundTo')}>
            <select className="input" value={cancelForm.refundDestination} onChange={(e) => setCancelForm({ ...cancelForm, refundDestination: e.target.value })}>
              {['ORIGINAL_METHOD', 'CASH', ...(b.userId ? ['WALLET'] : []), 'NONE'].map((d) => (
                <option key={d} value={d}>
                  {t(`refundDestination.${d}`)}
                </option>
              ))}
            </select>
          </Field>
          {cancelForm.refundDestination !== 'NONE' && (
            <Field label={t('bookingsAdmin.refundAmount')} hint={t('bookingsAdmin.refundMax', { amount: money(refundable) })}>
              <input className="input" type="number" min={1} max={refundable} value={cancelForm.refundAmount} onChange={(e) => setCancelForm({ ...cancelForm, refundAmount: e.target.value })} placeholder={String(refundable)} />
            </Field>
          )}
        </ConfirmDialog>
      )}
      {dialog === 'correct' && (
        <ConfirmDialog
          title={t('bookingsAdmin.correct')}
          confirmLabel={t('common.save')}
          requireReason
          onClose={() => setDialog(null)}
          onConfirm={async (reason) => {
            await api.patch(`/bookings/${id}/correction`, { reason, customerName: correct.customerName, customerPhone: correct.customerPhone || undefined, customerEmail: correct.customerEmail || undefined });
            await refresh();
          }}
        >
          <Field label={t('auth.name')}>
            <input className="input" value={correct.customerName} onChange={(e) => setCorrect({ ...correct, customerName: e.target.value })} />
          </Field>
          <Field label={t('auth.phone')}>
            <input className="input ltr" value={correct.customerPhone} onChange={(e) => setCorrect({ ...correct, customerPhone: e.target.value })} />
          </Field>
          <Field label={t('auth.email')}>
            <input className="input ltr" value={correct.customerEmail} onChange={(e) => setCorrect({ ...correct, customerEmail: e.target.value })} />
          </Field>
        </ConfirmDialog>
      )}
      {dialog === 'move' && (
        <MoveSeatDialog booking={b} value={move} onChange={setMove} onClose={() => setDialog(null)} onDone={refresh} />
      )}
      {dialog === 'resend' && (
        <ConfirmDialog
          title={t('bookingsAdmin.resend')}
          body={t('bookingsAdmin.resendBody')}
          confirmLabel={t('bookingsAdmin.resend')}
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            await api.post(`/bookings/${id}/resend-tickets`);
            toast.show(t('bookingsAdmin.resent'), 'ok');
          }}
        />
      )}
    </div>
  );
}

function MoveSeatDialog({ booking, value, onChange, onClose, onDone }: { booking: Booking; value: { bookingSeatId: string; toLabel: string }; onChange: (v: { bookingSeatId: string; toLabel: string }) => void; onClose: () => void; onDone: () => Promise<unknown> }) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<unknown>(null);
  const map = useQuery({ queryKey: ['seatmap', booking.showtime.id], queryFn: () => api.get<{ levels: { sections: { seats: { id: string; label: string; state: string }[] }[] }[] }>(`/showtimes/${booking.showtime.id}/seats`) });
  const available = map.data?.levels.flatMap((l) => l.sections.flatMap((s) => s.seats.filter((x) => x.state === 'AVAILABLE'))) ?? [];
  return (
    <Modal title={t('bookingsAdmin.moveSeat')} onClose={onClose}>
      <div className="stack">
        <Field label={t('bookingsAdmin.fromSeat')}>
          <select className="input" value={value.bookingSeatId} onChange={(e) => onChange({ ...value, bookingSeatId: e.target.value })}>
            <option value="">—</option>
            {booking.seats.filter((s) => s.status === 'SOLD').map((s) => (
              <option key={s.id} value={s.id}>
                {s.seatLabel}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('bookingsAdmin.toSeat')}>
          <input className="input ltr" list="free-seats" value={value.toLabel} onChange={(e) => onChange({ ...value, toLabel: e.target.value.toUpperCase() })} />
          <datalist id="free-seats">
            {available.map((s) => (
              <option key={s.id} value={s.label} />
            ))}
          </datalist>
        </Field>
        <Field label={t('common.reason')}>
          <textarea className="input" value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <ErrorBox error={error} />
        <button
          className="btn primary"
          disabled={!value.bookingSeatId || !value.toLabel || reason.trim().length < 3}
          onClick={async () => {
            const target = available.find((s) => s.label === value.toLabel);
            if (!target) return setError(new Error(t('errors.SEAT_UNAVAILABLE')));
            try {
              await api.post(`/bookings/${booking.id}/move-seat`, { bookingSeatId: value.bookingSeatId, toSeatId: target.id, reason });
              await onDone();
              onClose();
            } catch (e) {
              setError(e);
            }
          }}
        >
          {t('bookingsAdmin.moveSeat')}
        </button>
      </div>
    </Modal>
  );
}

export function StaffBookingDetailPage() {
  return (
    <main className="container">
      <BookingAdminDetail />
    </main>
  );
}

export function StaffHomePage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const tiles = [
    { to: '/staff/scanner', key: 'scanner', ok: can('tickets.scan') },
    { to: '/staff/box-office', key: 'boxOffice', ok: can('box_office.sell') },
    { to: '/staff/bookings', key: 'bookings', ok: can('bookings.view') },
  ].filter((x) => x.ok);
  return (
    <main className="container">
      <h1>{t('staff.title')}</h1>
      {!tiles.length && <Empty title={t('staff.noTools')} />}
      <div className="grid-3">
        {tiles.map((x) => (
          <Link key={x.to} to={x.to} className="panel" style={{ display: 'grid', gap: '0.25rem' }}>
            <h3 style={{ margin: 0 }}>{t(`staff.${x.key}`)}</h3>
            <span className="muted">{t(`staff.${x.key}Hint`)}</span>
          </Link>
        ))}
      </div>
    </main>
  );
}
