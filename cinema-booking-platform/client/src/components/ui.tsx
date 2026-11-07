import QRCode from 'qrcode';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useErrorText } from '../app/toast';
import { mediaUrl } from '../lib/api';
import { movieTitle } from '../lib/format';
import type { Movie } from '../lib/types';

export function Spinner() {
  const { t } = useTranslation();
  return <div className="spinner" role="status" aria-label={t('common.loading')} />;
}

export function ErrorBox({ error }: { error: unknown }) {
  const text = useErrorText();
  if (!error) return null;
  return (
    <div className="alert danger" role="alert">
      {text(error)}
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <h3>{title}</h3>
      {children}
    </div>
  );
}

export function Field({ label, hint, error, children, className }: { label: string; hint?: ReactNode; error?: string; children: ReactNode; className?: string }) {
  return (
    <label className={`field ${className ?? ''}`}>
      <span>{label}</span>
      {children}
      {hint && <small className="hint">{hint}</small>}
      {error && <small className="error">{error}</small>}
    </label>
  );
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const { t } = useTranslation();
  const id = useId();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);
  return createPortal(
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-labelledby={id}>
        <header>
          <h3 id={id}>{title}</h3>
          <button className="btn ghost sm" onClick={onClose} aria-label={t('common.close')}>
            ✕
          </button>
        </header>
        {children}
      </div>
    </div>,
    document.body,
  );
}

/** Confirmation with an optional mandatory reason (used for audited admin actions). */
export function ConfirmDialog({
  title,
  body,
  confirmLabel,
  danger,
  requireReason,
  onConfirm,
  onClose,
  children,
}: {
  title: string;
  body?: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  requireReason?: boolean;
  onConfirm: (reason: string) => Promise<void> | void;
  onClose: () => void;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  return (
    <Modal title={title} onClose={onClose}>
      <div className="stack">
        {body && <div className="muted">{body}</div>}
        {children}
        {requireReason && (
          <Field label={t('common.reason')}>
            <textarea className="input" value={reason} onChange={(e) => setReason(e.target.value)} required minLength={3} />
          </Field>
        )}
        <ErrorBox error={error} />
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button className="btn ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button
            className={`btn ${danger ? 'danger' : 'primary'}`}
            disabled={busy || (requireReason && reason.trim().length < 3)}
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                await onConfirm(reason.trim());
                onClose();
              } catch (e) {
                setError(e);
              } finally {
                setBusy(false);
              }
            }}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </Modal>
  );
}

export function Pagination({ page, totalPages, onChange }: { page: number; totalPages: number; onChange: (p: number) => void }) {
  const { t } = useTranslation();
  if (totalPages <= 1) return null;
  return (
    <nav className="pagination" aria-label={t('common.pagination')}>
      <button className="btn sm" disabled={page <= 1} onClick={() => onChange(page - 1)}>
        {t('common.previous')}
      </button>
      <span className="muted num">{t('common.pageOf', { page, total: totalPages })}</span>
      <button className="btn sm" disabled={page >= totalPages} onClick={() => onChange(page + 1)}>
        {t('common.next')}
      </button>
    </nav>
  );
}

const STATUS_TONE: Record<string, string> = {
  CONFIRMED: 'ok',
  SUCCEEDED: 'ok',
  VALID: 'ok',
  ACTIVE: 'ok',
  COMPLETED: 'ok',
  RESOLVED: 'ok',
  SENT: 'ok',
  AVAILABLE: 'ok',
  SCHEDULED: 'ok',
  PENDING_PAYMENT: 'warn',
  PENDING: 'warn',
  IN_PROGRESS: 'warn',
  NEW: 'warn',
  COMING_SOON: 'warn',
  PARTIALLY_REFUNDED: 'warn',
  USED: '',
  CANCELLED: 'danger',
  FAILED: 'danger',
  BANNED: 'danger',
  DISABLED: 'danger',
  EXPIRED: 'danger',
  REFUNDED: 'warn',
  FINISHED: '',
};

export function StatusBadge({ status, group = 'status' }: { status: string; group?: string }) {
  const { t } = useTranslation();
  return <span className={`badge ${STATUS_TONE[status] ?? ''}`}>{t(`${group}.${status}`, { defaultValue: status })}</span>;
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { id: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map((tab) => (
        <button key={tab.id} role="tab" aria-selected={tab.id === value} onClick={() => onChange(tab.id)}>
          {tab.label}
        </button>
      ))}
    </div>
  );
}

export function Countdown({ until, onExpire }: { until: string; onExpire?: () => void }) {
  const [now, setNow] = useState(Date.now());
  const fired = useRef(false);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const left = Math.max(0, new Date(until).getTime() - now);
  useEffect(() => {
    if (left === 0 && !fired.current) {
      fired.current = true;
      onExpire?.();
    }
  }, [left, onExpire]);
  const m = Math.floor(left / 60000);
  const s = Math.floor((left % 60000) / 1000);
  return (
    <span className={`countdown ${left < 60_000 ? 'urgent' : ''}`} aria-live="off">
      {String(m).padStart(2, '0')}:{String(s).padStart(2, '0')}
    </span>
  );
}

export function QrCode({ value, size = 150 }: { value: string; size?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (ref.current) void QRCode.toCanvas(ref.current, value, { width: size, margin: 1, errorCorrectionLevel: 'M' });
  }, [value, size]);
  return <canvas ref={ref} width={size} height={size} aria-label="QR" />;
}

export function Poster({ movie, rank }: { movie: Pick<Movie, 'title' | 'titleAr' | 'posterUrl' | 'ageRating'>; rank?: number }) {
  const [failed, setFailed] = useState(false);
  const src = mediaUrl(movie.posterUrl);
  return (
    <div className="poster">
      {src && !failed ? (
        <img src={src} alt={movieTitle(movie)} loading="lazy" onError={() => setFailed(true)} />
      ) : (
        <div className="poster-fallback">{movieTitle(movie)}</div>
      )}
      {movie.ageRating && <span className="rating">{movie.ageRating}</span>}
      {rank !== undefined && <span className="rank" aria-hidden="true">{rank}</span>}
    </div>
  );
}

export function PosterCard({ movie, rank, meta }: { movie: Movie; rank?: number; meta?: ReactNode }) {
  return (
    <Link to={`/movies/${movie.id}`} className="poster-card">
      <Poster movie={movie} rank={rank} />
      <div>
        <div className="title">{movieTitle(movie)}</div>
        {meta && <div className="meta">{meta}</div>}
      </div>
    </Link>
  );
}

export function DevCode({ code }: { code?: string }) {
  const { t } = useTranslation();
  if (!code) return null;
  return (
    <p className="alert warn">
      {t('auth.devCode')} <span className="dev-code">{code}</span>
    </p>
  );
}
