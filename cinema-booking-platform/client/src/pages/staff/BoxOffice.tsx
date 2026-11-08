import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { usePublicSettings } from '../../app/settings';
import { useErrorText, useToast } from '../../app/toast';
import { SeatMap } from '../../components/SeatMap';
import { ErrorBox, Field, Spinner } from '../../components/ui';
import { api, openForPrint } from '../../lib/api';
import { cinemaDay, dateTime, dayNum, money, movieTitle, nextDays, time, weekday } from '../../lib/format';
import type { Booking, MapSeat, Quote, SeatMap as SeatMapData, Showtime } from '../../lib/types';
import { PriceLines } from '../Booking';

interface AwaitingBooking extends Booking {
  showtime: Booking['showtime'];
}

/** Staff-made "pay at the cinema" reservations waiting for the customer to pay at the counter. */
function AwaitingPayment({ onChanged }: { onChanged: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const [busyId, setBusyId] = useState<string | null>(null);
  const list = useQuery({ queryKey: ['awaiting-payment'], queryFn: () => api.get<AwaitingBooking[]>('/box-office/awaiting-payment'), refetchInterval: 10_000 });
  if (!list.data?.length) return null;
  const confirm = async (b: AwaitingBooking, paymentMethod: 'CASH' | 'SHAM_CASH') => {
    setBusyId(b.id);
    try {
      await api.post(`/box-office/bookings/${b.id}/confirm-cash`, { paymentMethod });
      toast.show(t('boxOffice.cashConfirmed', { number: b.bookingNumber }), 'ok');
      await qc.invalidateQueries({ queryKey: ['awaiting-payment'] });
      onChanged();
    } catch (e) {
      toast.error(e);
      await qc.invalidateQueries({ queryKey: ['awaiting-payment'] });
    } finally {
      setBusyId(null);
    }
  };
  return (
    <section className="panel stack" style={{ marginBlockEnd: '1.5rem' }}>
      <h3>{t('boxOffice.awaitingTitle')}</h3>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>{t('booking.number')}</th>
              <th>{t('boxOffice.customerName')}</th>
              <th>{t('booking.seats')}</th>
              <th>{t('checkout.total')}</th>
              <th>{t('boxOffice.dueBy')}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {list.data.map((b) => (
              <tr key={b.id}>
                <td className="ltr">{b.bookingNumber}</td>
                <td>
                  {b.customerName}
                  <br />
                  <small className="muted ltr">{b.customerPhone}</small>
                </td>
                <td>{b.seats.map((s) => s.seatLabel).join(', ')}</td>
                <td>{money(b.total)}</td>
                <td>{b.holdExpiresAt ? <span className="num">{time(b.holdExpiresAt)}</span> : null}</td>
                <td className="row">
                  <button className="btn sm primary" disabled={busyId === b.id} onClick={() => confirm(b, 'CASH')}>
                    {t('boxOffice.receivedCash')}
                  </button>
                  <button className="btn sm" disabled={busyId === b.id} onClick={() => confirm(b, 'SHAM_CASH')}>
                    {t('boxOffice.receivedSham')}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** Walk-in sales at the counter: showtime → seats (both levels) → customer → cash / Sham Cash. */
export default function BoxOfficePage() {
  const { t } = useTranslation();
  const toast = useToast();
  const errorText = useErrorText();
  const { data: settings } = usePublicSettings();
  const [day, setDay] = useState(cinemaDay(new Date()));
  const [showtimeId, setShowtimeId] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoteError, setQuoteError] = useState<unknown>(null);
  const [form, setForm] = useState({ customerName: '', customerPhone: '', customerEmail: '', paymentMethod: 'CASH' as 'CASH' | 'SHAM_CASH' | 'PAY_AT_CINEMA', externalRef: '', promoCode: '' });
  const [printing, setPrinting] = useState(false);
  const [done, setDone] = useState<Booking | null>(null);
  const [busy, setBusy] = useState(false);

  const showtimes = useQuery({ queryKey: ['bo-showtimes', day], queryFn: () => api.get<Showtime[]>(`/showtimes?date=${day}&days=1`) });
  const map = useQuery({ queryKey: ['seatmap', showtimeId], queryFn: () => api.get<SeatMapData>(`/showtimes/${showtimeId}/seats`), enabled: Boolean(showtimeId), refetchInterval: 8_000 });
  const max = settings?.booking.maxSeatsPerBooking ?? 10;

  useEffect(() => {
    if (!showtimeId || !selected.size) return setQuote(null);
    const ctl = setTimeout(async () => {
      try {
        setQuote(await api.post<Quote>('/box-office/quote', { showtimeId, seatIds: [...selected], promoCode: form.promoCode || undefined }));
        setQuoteError(null);
      } catch (e) {
        setQuoteError(e);
      }
    }, 250);
    return () => clearTimeout(ctl);
  }, [showtimeId, selected, form.promoCode]);

  const labels = useMemo(() => {
    const m = new Map<string, string>();
    map.data?.levels.forEach((l) => l.sections.forEach((s) => s.seats.forEach((x) => m.set(x.id, x.label))));
    return m;
  }, [map.data]);

  const toggle = (seat: MapSeat) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(seat.id)) next.delete(seat.id);
      else if (next.size < max) next.add(seat.id);
      return next;
    });

  const sell = async () => {
    setBusy(true);
    try {
      const b = await api.post<Booking>('/box-office/bookings', {
        showtimeId,
        seatIds: [...selected],
        customerName: form.customerName,
        customerPhone: form.customerPhone,
        customerEmail: form.customerEmail || undefined,
        paymentMethod: form.paymentMethod,
        externalRef: form.externalRef || undefined,
        promoCode: form.promoCode || undefined,
      });
      setDone(b);
      setSelected(new Set());
      setForm({ customerName: '', customerPhone: '', customerEmail: '', paymentMethod: 'CASH', externalRef: '', promoCode: '' });
      void map.refetch();
    } catch (e) {
      toast.error(e);
      void map.refetch();
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="container">
      <div className="page-head">
        <h1>{t('boxOffice.title')}</h1>
        <Link to="/staff/bookings" className="btn">
          {t('boxOffice.findBooking')}
        </Link>
      </div>
      {done && (
        <div className="alert ok row between" style={{ marginBlockEnd: '1rem' }}>
          <span>
            {done.status === 'PENDING_PAYMENT'
              ? t('boxOffice.reserved', { number: done.bookingNumber, minutes: settings?.booking.inCinemaHoldMinutes ?? 30, seats: done.seats.map((s) => s.seatLabel).join(', ') })
              : t('boxOffice.sold', { number: done.bookingNumber, seats: done.seats.map((s) => s.seatLabel).join(', ') })}
          </span>
          <span className="row">
            {done.status !== 'PENDING_PAYMENT' && (
              <button
                className="btn sm"
                disabled={printing}
                onClick={async () => {
                  setPrinting(true);
                  try {
                    await openForPrint(`/tickets/booking/${done.id}/pdf`);
                  } catch (e) {
                    toast.error(e);
                  } finally {
                    setPrinting(false);
                  }
                }}
              >
                {t('boxOffice.printTicket')}
              </button>
            )}
            <Link className="btn sm" to={`/staff/bookings/${done.id}`}>
              {t('boxOffice.openTickets')}
            </Link>
          </span>
        </div>
      )}
      <AwaitingPayment onChanged={() => void map.refetch()} />
      <div className="day-strip" role="group" aria-label={t('movies.pickDay')}>
        {nextDays(7).map((d) => (
          <button key={d} className="day" aria-pressed={d === day} onClick={() => (setDay(d), setShowtimeId(null), setSelected(new Set()))}>
            <span>{weekday(`${d}T12:00:00Z`)}</span>
            <strong>{dayNum(`${d}T12:00:00Z`)}</strong>
          </button>
        ))}
      </div>
      <div className="times" style={{ marginBlockEnd: '1.5rem' }}>
        {showtimes.isLoading && <Spinner />}
        {showtimes.data?.length === 0 && <p className="muted">{t('movies.noShowtimes')}</p>}
        {showtimes.data?.map((s) => (
          <button key={s.id} className="stub" style={{ borderColor: s.id === showtimeId ? 'var(--curtain)' : undefined, borderStyle: s.id === showtimeId ? 'solid' : undefined, cursor: 'pointer' }} onClick={() => (setShowtimeId(s.id), setSelected(new Set()), setDone(null))}>
            <strong>{time(s.startsAt)}</strong>
            <small>{movieTitle(s.movie)}</small>
          </button>
        ))}
      </div>
      {showtimeId && (map.isLoading ? <Spinner /> : map.data ? (
        <div className="booking-layout">
          <SeatMap map={map.data} selected={selected} onToggle={toggle} />
          <aside className="panel summary stack">
            <h3>{t('boxOffice.customer')}</h3>
            <div className="chips">
              {[...selected].map((id) => (
                <span key={id} className="chip">
                  {labels.get(id)}
                </span>
              ))}
            </div>
            <Field label={t('boxOffice.customerName')}>
              <input className="input" value={form.customerName} onChange={(e) => setForm({ ...form, customerName: e.target.value })} required />
            </Field>
            <Field label={t('boxOffice.customerPhone')}>
              <input className="input ltr" type="tel" value={form.customerPhone} onChange={(e) => setForm({ ...form, customerPhone: e.target.value })} required />
            </Field>
            <Field label={t('boxOffice.customerEmail')}>
              <input className="input ltr" type="email" value={form.customerEmail} onChange={(e) => setForm({ ...form, customerEmail: e.target.value })} />
            </Field>
            <Field label={t('checkout.promo')}>
              <input className="input ltr" value={form.promoCode} onChange={(e) => setForm({ ...form, promoCode: e.target.value.toUpperCase() })} />
            </Field>
            <Field label={t('checkout.method')}>
              <select className="input" value={form.paymentMethod} onChange={(e) => setForm({ ...form, paymentMethod: e.target.value as typeof form.paymentMethod })}>
                <option value="CASH">{t('payment.CASH')}</option>
                <option value="SHAM_CASH">{t('payment.SHAM_CASH')}</option>
                <option value="PAY_AT_CINEMA">{t('payment.PAY_AT_CINEMA')}</option>
              </select>
            </Field>
            {form.paymentMethod === 'SHAM_CASH' && (
              <Field label={t('boxOffice.shamRef')}>
                <input className="input ltr" value={form.externalRef} onChange={(e) => setForm({ ...form, externalRef: e.target.value })} />
              </Field>
            )}
            {quoteError ? <div className="alert danger">{errorText(quoteError)}</div> : null}
            {quote && <PriceLines q={quote} />}
            <button className="btn primary lg block" disabled={busy || !selected.size || form.customerName.trim().length < 2 || form.customerPhone.trim().length < 8} onClick={sell}>
              {quote
                ? form.paymentMethod === 'PAY_AT_CINEMA'
                  ? t('boxOffice.reserveFor', { amount: money(quote.total) })
                  : t('boxOffice.sellFor', { amount: money(quote.total) })
                : t('boxOffice.sellNow')}
            </button>
            <p className="faint" style={{ fontSize: 'var(--step--1)' }}>
              {t('boxOffice.recordedAs', { time: dateTime(new Date()) })}
            </p>
          </aside>
        </div>
      ) : <ErrorBox error={map.error} />)}
    </main>
  );
}
