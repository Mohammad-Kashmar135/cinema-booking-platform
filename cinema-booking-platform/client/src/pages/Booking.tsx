import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '../app/auth';
import { usePublicSettings } from '../app/settings';
import { useErrorText, useToast } from '../app/toast';
import { SeatMap } from '../components/SeatMap';
import { Countdown, ErrorBox, Field, Poster, Spinner } from '../components/ui';
import { api, ApiError } from '../lib/api';
import { fullDate, localized, money, movieTitle, time } from '../lib/format';
import type { Booking, MapSeat, Quote, SeatMap as SeatMapData, Showtime } from '../lib/types';

const selectionKey = (showtimeId: string) => `cb.sel.${showtimeId}`;

function PriceLines({ q }: { q: Pick<Quote, 'subtotal' | 'discountAmount' | 'serviceFee' | 'tax' | 'total'> & { appliedDiscount?: Quote['appliedDiscount'] } }) {
  const { t } = useTranslation();
  return (
    <div>
      <div className="line">
        <span className="muted">{t('checkout.subtotal')}</span>
        <span className="num">{money(q.subtotal)}</span>
      </div>
      {q.discountAmount > 0 && (
        <div className="line">
          <span className="muted">
            {t('checkout.discount')}
            {q.appliedDiscount ? ` (${q.appliedDiscount.label})` : ''}
          </span>
          <span className="num">−{money(q.discountAmount)}</span>
        </div>
      )}
      {q.serviceFee > 0 && (
        <div className="line">
          <span className="muted">{t('checkout.serviceFee')}</span>
          <span className="num">{money(q.serviceFee)}</span>
        </div>
      )}
      {q.tax > 0 && (
        <div className="line">
          <span className="muted">{t('checkout.tax')}</span>
          <span className="num">{money(q.tax)}</span>
        </div>
      )}
      <div className="line total">
        <span>{t('checkout.total')}</span>
        <span className="num">{money(q.total)}</span>
      </div>
    </div>
  );
}

/** Seat selection: no hold is created here — the hold timer starts when the customer proceeds to payment. */
export function ShowtimePage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const { user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const toast = useToast();
  const errorText = useErrorText();
  const { data: settings } = usePublicSettings();
  const showtime = useQuery({ queryKey: ['showtime', id], queryFn: () => api.get<Showtime>(`/showtimes/${id}`) });
  const map = useQuery({ queryKey: ['seatmap', id], queryFn: () => api.get<SeatMapData>(`/showtimes/${id}/seats`), refetchInterval: 20_000 });
  const [selected, setSelected] = useState<Set<string>>(() => {
    try {
      return new Set(JSON.parse(sessionStorage.getItem(selectionKey(id)) ?? '[]') as string[]);
    } catch {
      return new Set();
    }
  });
  const [promo, setPromo] = useState('');
  const [appliedPromo, setAppliedPromo] = useState<string | undefined>();
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoteError, setQuoteError] = useState<unknown>(null);
  const [bestCount, setBestCount] = useState(2);
  const [busy, setBusy] = useState(false);
  const max = settings?.booking.maxSeatsPerBooking ?? 10;

  useEffect(() => {
    sessionStorage.setItem(selectionKey(id), JSON.stringify([...selected]));
  }, [selected, id]);

  // Drop selected seats that became unavailable on refresh.
  useEffect(() => {
    if (!map.data) return;
    const available = new Set(map.data.levels.flatMap((l) => l.sections.flatMap((s) => s.seats.filter((x) => x.state === 'AVAILABLE').map((x) => x.id))));
    setSelected((prev) => {
      const next = new Set([...prev].filter((sid) => available.has(sid)));
      if (next.size !== prev.size) toast.show(t('seats.someTaken'), 'error');
      return next.size !== prev.size ? next : prev;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map.data]);

  useEffect(() => {
    if (!selected.size) {
      setQuote(null);
      return;
    }
    const ctl = setTimeout(async () => {
      try {
        setQuote(await api.post<Quote>('/bookings/quote', { showtimeId: id, seatIds: [...selected], promoCode: appliedPromo }));
        setQuoteError(null);
      } catch (e) {
        setQuoteError(e);
        if (e instanceof ApiError && e.code.startsWith('PROMO_')) setAppliedPromo(undefined);
      }
    }, 250);
    return () => clearTimeout(ctl);
  }, [selected, appliedPromo, id]);

  const seatIndex = useMemo(() => {
    const m = new Map<string, MapSeat>();
    map.data?.levels.forEach((l) => l.sections.forEach((s) => s.seats.forEach((x) => m.set(x.id, x))));
    return m;
  }, [map.data]);

  if (showtime.isLoading || map.isLoading) return <Spinner />;
  if (showtime.error || !showtime.data || !map.data) return <main className="container"><ErrorBox error={showtime.error ?? map.error} /></main>;
  const st = showtime.data;

  const toggle = (seat: MapSeat) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(seat.id)) next.delete(seat.id);
      else if (next.size >= max) {
        toast.show(t('seats.maxReached', { max }), 'error');
        return prev;
      } else next.add(seat.id);
      return next;
    });
  };

  const pickBest = async () => {
    try {
      const res = await api.get<{ seatIds: string[] }>(`/bookings/best-seats/${id}?count=${bestCount}`);
      setSelected(new Set(res.seatIds));
    } catch (e) {
      toast.error(e);
    }
  };

  const proceed = async () => {
    if (!user) {
      navigate('/login', { state: { from: location.pathname } });
      return;
    }
    if (!user.emailVerified && !user.phoneVerified) {
      navigate('/account', { state: { verifyFirst: true } });
      return;
    }
    setBusy(true);
    try {
      const booking = await api.post<Booking>('/bookings', { showtimeId: id, seatIds: [...selected], promoCode: appliedPromo });
      sessionStorage.removeItem(selectionKey(id));
      navigate(`/checkout/${booking.id}`);
    } catch (e) {
      toast.error(e);
      void map.refetch();
    } finally {
      setBusy(false);
    }
  };

  const unavailable = !map.data.bookable;
  return (
    <main className="container">
      <div className="row" style={{ gap: '1rem', marginBlockEnd: '1.25rem', alignItems: 'center' }}>
        <div style={{ width: 64 }}>{st.movie && <Poster movie={st.movie} />}</div>
        <div>
          <h1 style={{ margin: 0 }}>{movieTitle(st.movie)}</h1>
          <div className="muted">
            {fullDate(st.startsAt)} — <span className="num">{time(st.startsAt)}</span> — {st.hall && localized(st.hall, 'name')} — {st.format && localized(st.format, 'name')}
          </div>
        </div>
      </div>
      {unavailable && <div className="alert warn" style={{ marginBlockEnd: '1rem' }}>{t(`errors.${map.data.unavailableReason ?? 'BOOKING_CLOSED'}`)}</div>}
      <div className="booking-layout">
        <SeatMap map={map.data} selected={selected} onToggle={toggle} disabled={unavailable} />
        <aside className="panel summary stack">
          <h3>{t('seats.yourSeats')}</h3>
          {selected.size === 0 ? (
            <p className="muted">{t('seats.pickHint', { max })}</p>
          ) : (
            <div className="chips">
              {[...selected].map((sid) => (
                <span key={sid} className="chip">
                  {seatIndex.get(sid)?.label}
                </span>
              ))}
            </div>
          )}
          <div className="row">
            <select className="input" style={{ width: 'auto' }} value={bestCount} onChange={(e) => setBestCount(Number(e.target.value))} aria-label={t('seats.howMany')}>
              {Array.from({ length: max }, (_, i) => i + 1).map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
            <button className="btn" onClick={pickBest} disabled={unavailable}>
              {t('seats.bestAvailable')}
            </button>
            {selected.size > 0 && (
              <button className="btn ghost sm" onClick={() => setSelected(new Set())}>
                {t('seats.clear')}
              </button>
            )}
          </div>
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault();
              setAppliedPromo(promo.trim().toUpperCase() || undefined);
            }}
          >
            <input className="input" style={{ flex: 1 }} value={promo} onChange={(e) => setPromo(e.target.value)} placeholder={t('checkout.promoPlaceholder')} aria-label={t('checkout.promo')} />
            <button className="btn">{t('checkout.apply')}</button>
          </form>
          {appliedPromo && !quoteError && quote?.appliedDiscount?.kind === 'PROMO_CODE' && <div className="alert ok">{t('checkout.promoApplied', { code: appliedPromo })}</div>}
          {appliedPromo && quote && quote.appliedDiscount?.kind === 'DISCOUNT' && <div className="alert warn">{t('checkout.betterDiscount')}</div>}
          {quoteError ? <div className="alert danger">{errorText(quoteError)}</div> : null}
          {quote && <PriceLines q={quote} />}
          <button className="btn primary lg block" disabled={!selected.size || busy || unavailable} onClick={proceed}>
            {user ? t('seats.proceed') : t('seats.loginToBook')}
          </button>
          <p className="faint" style={{ fontSize: 'var(--step--1)' }}>
            {t('seats.holdNote', { minutes: settings?.booking.holdMinutes ?? 10 })}
          </p>
        </aside>
      </div>
    </main>
  );
}

export function CheckoutPage() {
  const { t, i18n } = useTranslation();
  const { bookingId = '' } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const booking = useQuery({ queryKey: ['booking', bookingId], queryFn: () => api.get<Booking>(`/bookings/${bookingId}`) });
  const methods = useQuery({ queryKey: ['payment-methods'], queryFn: () => api.get<{ online: string[]; shamCashOnlineConfigured: boolean }>('/payments/methods') });
  const wallet = useQuery({ queryKey: ['wallet'], queryFn: () => api.get<{ balance: number }>('/wallet?pageSize=1') });
  const { data: settings } = usePublicSettings();
  const [method, setMethod] = useState<'MOCK' | 'SHAM_CASH' | 'WALLET' | null>(null);
  const [busy, setBusy] = useState(false);
  const [expired, setExpired] = useState(false);

  useEffect(() => {
    if (booking.data?.status === 'CONFIRMED') navigate(`/account/bookings/${bookingId}`, { replace: true });
  }, [booking.data, bookingId, navigate]);

  if (booking.isLoading) return <Spinner />;
  if (booking.error || !booking.data) return <main className="container"><ErrorBox error={booking.error} /></main>;
  const b = booking.data;
  const isExpired = expired || b.status !== 'PENDING_PAYMENT' || (b.holdExpiresAt && new Date(b.holdExpiresAt) < new Date());
  const balance = wallet.data?.balance ?? 0;
  const walletCovers = balance >= b.total;

  const pay = async () => {
    if (!method) return;
    setBusy(true);
    try {
      const res = await api.post<{ status: string; paymentId?: string; checkoutUrl?: string }>(`/bookings/${bookingId}/checkout`, { method });
      if (res.status === 'CONFIRMED') {
        await qc.invalidateQueries();
        toast.show(t('checkout.paid'), 'ok');
        navigate(`/account/bookings/${bookingId}`);
      } else if (res.checkoutUrl) {
        const url = new URL(res.checkoutUrl, window.location.origin);
        if (url.origin === window.location.origin) navigate(url.pathname);
        else window.location.assign(res.checkoutUrl);
      }
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };

  const release = async () => {
    try {
      await api.del(`/bookings/${bookingId}/hold`);
    } finally {
      navigate(`/showtimes/${b.showtime.id}`);
    }
  };

  const options: { id: 'MOCK' | 'SHAM_CASH' | 'WALLET'; title: string; note: string; disabled: boolean }[] = [
    ...(methods.data?.online.includes('MOCK') ? [{ id: 'MOCK' as const, title: t('payment.MOCK'), note: t('checkout.mockNote'), disabled: false }] : []),
    { id: 'SHAM_CASH', title: t('payment.SHAM_CASH'), note: methods.data?.shamCashOnlineConfigured ? t('checkout.shamNote') : t('checkout.shamUnavailable'), disabled: !methods.data?.shamCashOnlineConfigured },
    { id: 'WALLET', title: t('payment.WALLET'), note: walletCovers ? t('checkout.walletBalance', { balance: money(balance) }) : t('checkout.walletInsufficient', { balance: money(balance) }), disabled: !walletCovers },
  ];

  return (
    <main className="container">
      <div className="page-head">
        <h1>{t('checkout.title')}</h1>
        {!isExpired && b.holdExpiresAt && (
          <div className="row">
            <span className="muted">{t('checkout.holdLeft')}</span>
            <Countdown until={b.holdExpiresAt} onExpire={() => setExpired(true)} />
          </div>
        )}
      </div>
      {isExpired ? (
        <div className="panel stack">
          <h3>{t('checkout.expiredTitle')}</h3>
          <p className="muted">{t('checkout.expiredBody')}</p>
          <Link className="btn primary" to={`/showtimes/${b.showtime.id}`}>
            {t('checkout.chooseAgain')}
          </Link>
        </div>
      ) : (
        <div className="booking-layout">
          <section className="panel stack">
            <h3>{t('checkout.method')}</h3>
            <div className="pay-methods" role="radiogroup" aria-label={t('checkout.method')}>
              {options.map((o) => (
                <button
                  key={o.id}
                  role="radio"
                  className="pay-method"
                  aria-checked={method === o.id}
                  aria-disabled={o.disabled}
                  disabled={o.disabled}
                  onClick={() => setMethod(o.id)}
                >
                  <input type="radio" readOnly checked={method === o.id} tabIndex={-1} aria-hidden="true" />
                  <span>
                    <strong>{o.title}</strong>
                    <br />
                    <small className="muted">{o.note}</small>
                  </span>
                </button>
              ))}
            </div>
            <p className="faint" style={{ fontSize: 'var(--step--1)' }}>
              {t('checkout.walletRule')}
            </p>
            <p className="faint" style={{ fontSize: 'var(--step--1)' }}>
              {i18n.language === 'ar' ? settings?.booking.ticketPolicyAr : settings?.booking.ticketPolicyEn}
            </p>
          </section>
          <aside className="panel summary stack">
            <h3>{movieTitle(b.showtime.movie)}</h3>
            <div className="muted">
              {fullDate(b.showtime.startsAt)} — <span className="num">{time(b.showtime.startsAt)}</span>
            </div>
            <div className="chips">
              {b.seats.map((s) => (
                <span key={s.id} className="chip">
                  {s.seatLabel}
                </span>
              ))}
            </div>
            <PriceLines q={{ ...b, appliedDiscount: b.promoCode ? { kind: 'PROMO_CODE', label: b.promoCode.code, type: '', value: 0, amount: b.discountAmount } : b.discount ? { kind: 'DISCOUNT', label: localized(b.discount, 'name'), type: '', value: 0, amount: b.discountAmount } : null }} />
            <button className="btn primary lg block" disabled={!method || busy} onClick={pay}>
              {t('checkout.payNow', { amount: money(b.total) })}
            </button>
            <button className="btn ghost block" onClick={release}>
              {t('checkout.releaseSeats')}
            </button>
          </aside>
        </div>
      )}
    </main>
  );
}

interface CheckoutInfo {
  id: string;
  method: string;
  status: string;
  amount: number;
  bookingId: string;
  bookingNumber: string;
  holdExpiresAt: string | null;
}

/** Simulated hosted payment page of the development mock provider. */
export function MockGatewayPage() {
  const { t } = useTranslation();
  const { paymentId = '' } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const info = useQuery({ queryKey: ['payment-checkout', paymentId], queryFn: () => api.get<CheckoutInfo>(`/payments/${paymentId}/checkout`) });
  const [busy, setBusy] = useState(false);
  if (info.isLoading) return <Spinner />;
  if (info.error || !info.data) return <main className="container"><ErrorBox error={info.error} /></main>;
  const p = info.data;
  const finish = async (outcome: 'APPROVED' | 'DECLINED') => {
    setBusy(true);
    try {
      await api.post(`/payments/${paymentId}/mock/complete`, { outcome });
      navigate(`/checkout/return/${paymentId}`, { replace: true });
    } catch (e) {
      toast.error(e);
      setBusy(false);
    }
  };
  return (
    <main className="container auth-wrap">
      <div className="panel auth-card stack" style={{ background: '#f4f1f6', color: '#1d1420', borderColor: '#d9cfe0' }}>
        <div className="row between">
          <strong>{t('mockGateway.title')}</strong>
          <span className="badge" style={{ color: '#5d4a66', borderColor: '#cbbcd3' }}>
            {t('mockGateway.testMode')}
          </span>
        </div>
        <p style={{ color: '#5d4a66' }}>{t('mockGateway.explain')}</p>
        <dl className="kv">
          <dt>{t('booking.number')}</dt>
          <dd className="ltr">{p.bookingNumber}</dd>
          <dt>{t('checkout.total')}</dt>
          <dd>
            <strong>{money(p.amount)}</strong>
          </dd>
        </dl>
        <button className="btn primary lg block" disabled={busy || p.status !== 'PENDING'} onClick={() => finish('APPROVED')}>
          {t('mockGateway.approve')}
        </button>
        <button className="btn block" style={{ color: '#1d1420', background: '#fff' }} disabled={busy || p.status !== 'PENDING'} onClick={() => finish('DECLINED')}>
          {t('mockGateway.decline')}
        </button>
      </div>
    </main>
  );
}

/** Return URL: asks the backend to verify the payment with the provider before showing tickets. */
export function PaymentReturnPage() {
  const { t } = useTranslation();
  const { paymentId = '' } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const errorText = useErrorText();
  const [state, setState] = useState<{ status: 'verifying' | 'failed' | 'pending' | 'error'; message?: string; bookingId?: string }>({ status: 'verifying' });

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const info = await api.get<CheckoutInfo>(`/payments/${paymentId}/checkout`);
        for (let attempt = 0; attempt < 5 && !cancelled; attempt++) {
          const res = await api.post<{ status: string; reason?: string }>(`/bookings/${info.bookingId}/payments/${paymentId}/verify`);
          if (res.status === 'CONFIRMED') {
            await qc.invalidateQueries();
            navigate(`/account/bookings/${info.bookingId}`, { replace: true, state: { justPaid: true } });
            return;
          }
          if (res.status === 'FAILED') {
            setState({ status: 'failed', message: res.reason, bookingId: info.bookingId });
            return;
          }
          await new Promise((r) => setTimeout(r, 2000));
        }
        setState({ status: 'pending', bookingId: info.bookingId });
      } catch (e) {
        setState({ status: 'error', message: errorText(e) });
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paymentId]);

  return (
    <main className="container auth-wrap">
      <div className="panel auth-card stack" style={{ textAlign: 'center' }}>
        {state.status === 'verifying' && (
          <>
            <Spinner />
            <p>{t('checkout.verifying')}</p>
          </>
        )}
        {state.status === 'failed' && (
          <>
            <h2>{t('checkout.failedTitle')}</h2>
            <p className="muted">{t('checkout.failedBody')}</p>
            <Link className="btn primary" to={`/checkout/${state.bookingId}`}>
              {t('checkout.tryAgain')}
            </Link>
          </>
        )}
        {state.status === 'pending' && (
          <>
            <h2>{t('checkout.pendingTitle')}</h2>
            <p className="muted">{t('checkout.pendingBody')}</p>
            <Link className="btn" to={`/account/bookings/${state.bookingId}`}>
              {t('checkout.viewBooking')}
            </Link>
          </>
        )}
        {state.status === 'error' && (
          <>
            <h2>{t('checkout.failedTitle')}</h2>
            <p className="alert danger">{state.message}</p>
            <Link className="btn" to="/account/bookings">
              {t('nav.myBookings')}
            </Link>
          </>
        )}
      </div>
    </main>
  );
}

export { PriceLines, Field };
