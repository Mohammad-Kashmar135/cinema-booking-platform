import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useToast } from '../../app/toast';
import { FormFields, formToPayload, rowToForm, type FieldDef, type Values } from '../../components/CrudPage';
import { ConfirmDialog, Empty, ErrorBox, Field, Modal, Pagination, Poster, Spinner, StatusBadge } from '../../components/ui';
import { api, mediaUrl, qs } from '../../lib/api';
import { cinemaDay, dateTime, localized, movieTitle, nextDays, time, toLocalInput, fromLocalInput } from '../../lib/format';
import type { Genre, Movie, Paginated, Showtime } from '../../lib/types';

export function MoviesAdmin() {
  const { t } = useTranslation();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const { data, isLoading } = useQuery({ queryKey: ['admin-movies', page, search], queryFn: () => api.get<Paginated<Movie & { _count: { showtimes: number } }>>(`/movies/admin/list${qs({ page, search })}`) });
  return (
    <>
      <div className="page-head">
        <h1>{t('admin.nav.movies')}</h1>
        <div className="row">
          <input className="input" placeholder={t('common.search')} value={search} onChange={(e) => setSearch(e.target.value)} aria-label={t('common.search')} />
          <Link to="/admin/movies/new" className="btn primary">
            {t('moviesAdmin.add')}
          </Link>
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
                <th />
                <th>{t('fields.title')}</th>
                <th>{t('common.status')}</th>
                <th>{t('moviesAdmin.published')}</th>
                <th>{t('moviesAdmin.duration')}</th>
                <th>{t('admin.nav.showtimes')}</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((m) => (
                <tr key={m.id}>
                  <td style={{ width: 48 }}>
                    <Poster movie={m} />
                  </td>
                  <td>
                    <Link to={`/admin/movies/${m.id}`}>{movieTitle(m)}</Link>
                  </td>
                  <td>
                    <StatusBadge status={m.status} group="movieStatus" />
                  </td>
                  <td>{m.isPublished ? <span className="badge ok">{t('moviesAdmin.yes')}</span> : <span className="badge">{t('moviesAdmin.draft')}</span>}</td>
                  <td>
                    {m.durationMinutes} {t('common.minutes')}
                  </td>
                  <td>{m._count.showtimes}</td>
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

const csv = (v: unknown) => (Array.isArray(v) ? v.join(', ') : '');
const fromCsv = (v: unknown) =>
  String(v ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

export function MovieEditor() {
  const { t } = useTranslation();
  const { id } = useParams();
  const isNew = !id || id === 'new';
  const navigate = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const genres = useQuery({ queryKey: ['genres'], queryFn: () => api.get<Genre[]>('/genres') });
  const movie = useQuery({ queryKey: ['admin-movie', id], queryFn: () => api.get<Movie>(`/movies/${id}`), enabled: !isNew });
  const [values, setValues] = useState<Values | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [mediaUrlInput, setMediaUrlInput] = useState({ type: 'IMAGE', url: '' });
  const [publishing, setPublishing] = useState(false);
  const [notify, setNotify] = useState(false);

  const fields: FieldDef[] = [
    { name: 'title', label: t('fields.titleEn'), required: true },
    { name: 'titleAr', label: t('fields.titleAr') },
    { name: 'originalTitle', label: t('fields.originalTitle') },
    { name: 'director', label: t('fields.director') },
    { name: 'description', label: t('fields.descriptionEn'), type: 'textarea', required: true },
    { name: 'descriptionAr', label: t('fields.descriptionAr'), type: 'textarea' },
    { name: 'castCsv', label: t('fields.cast'), hint: t('fields.commaHint'), span: true },
    { name: 'genreIds', label: t('fields.genres'), type: 'multiselect', options: (genres.data ?? []).map((g) => ({ value: g.id, label: localized(g, 'name') })) },
    { name: 'durationMinutes', label: t('moviesAdmin.duration'), type: 'number', required: true, min: 1, hint: t('fields.durationHint') },
    { name: 'ageRating', label: t('fields.ageRating'), ltr: true },
    { name: 'status', label: t('common.status'), type: 'select', required: true, options: ['COMING_SOON', 'AVAILABLE', 'FINISHED'].map((v) => ({ value: v, label: t(`movieStatus.${v}`) })) },
    { name: 'originalLanguage', label: t('movies.originalLanguage') },
    { name: 'audioLanguage', label: t('movies.audio') },
    { name: 'subtitlesCsv', label: t('movies.subtitles'), hint: t('fields.commaHint') },
    { name: 'releaseDate', label: t('movies.releaseDate'), type: 'date' },
    { name: 'bookingStartAt', label: t('fields.bookingStart'), type: 'datetime' },
    { name: 'bookingEndAt', label: t('fields.bookingEnd'), type: 'datetime' },
    { name: 'trailerUrl', label: t('fields.trailerUrl'), ltr: true, span: true },
    { name: 'posterUrl', label: t('fields.posterUrl'), ltr: true, span: true, hint: t('fields.posterHint') },
  ];

  if (!isNew && movie.isLoading) return <Spinner />;
  const m = movie.data;
  const form: Values =
    values ??
    (() => {
      const base = rowToForm(fields, (m ?? { status: 'COMING_SOON' }) as unknown as Values);
      return { ...base, castCsv: csv(m?.cast), subtitlesCsv: csv(m?.subtitleLanguages), genreIds: m?.genres?.map((g) => g.genre.id) ?? [] };
    })();

  const save = async () => {
    setError(null);
    const raw = formToPayload(fields, form, !isNew);
    const { castCsv: _c, subtitlesCsv: _s, ...rest } = raw;
    const payload = { ...rest, cast: fromCsv(form.castCsv), subtitleLanguages: fromCsv(form.subtitlesCsv), releaseDate: form.releaseDate || (isNew ? undefined : null) };
    try {
      if (isNew) {
        const created = await api.post<Movie>('/movies', payload);
        toast.show(t('common.saved'), 'ok');
        navigate(`/admin/movies/${created.id}`, { replace: true });
      } else {
        await api.patch(`/movies/${id}`, payload);
        toast.show(t('common.saved'), 'ok');
        setValues(null);
        void qc.invalidateQueries({ queryKey: ['admin-movie', id] });
      }
    } catch (e) {
      setError(e);
    }
  };

  const upload = async (path: string, file: File, extra?: Record<string, string>) => {
    const fd = new FormData();
    fd.append('file', file);
    Object.entries(extra ?? {}).forEach(([k, v]) => fd.append(k, v));
    try {
      await api.post(path, fd);
      void qc.invalidateQueries({ queryKey: ['admin-movie', id] });
      toast.show(t('common.saved'), 'ok');
    } catch (e) {
      toast.error(e);
    }
  };

  return (
    <div className="stack" style={{ ['--space' as string]: '1.5rem' }}>
      <div className="page-head">
        <h1>{isNew ? t('moviesAdmin.add') : movieTitle(m)}</h1>
        {!isNew && m && (
          <div className="row">
            {m.isPublished ? <span className="badge ok">{t('moviesAdmin.published')}</span> : <span className="badge">{t('moviesAdmin.draft')}</span>}
            <button className="btn" onClick={() => setPublishing(true)}>
              {m.isPublished ? t('moviesAdmin.unpublish') : t('moviesAdmin.publish')}
            </button>
            <Link className="btn" to={`/admin/showtimes?movieId=${m.id}`}>
              {t('admin.nav.showtimes')}
            </Link>
          </div>
        )}
      </div>
      <form
        className="panel stack"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <FormFields fields={fields} values={form} onChange={setValues} />
        <ErrorBox error={error} />
        <div className="row">
          <button className="btn primary">{t('common.save')}</button>
        </div>
      </form>
      {!isNew && m && (
        <section className="panel stack">
          <h3>{t('moviesAdmin.media')}</h3>
          <div className="row">
            <label className="btn">
              {t('moviesAdmin.uploadPoster')}
              <input type="file" hidden accept="image/jpeg,image/png,image/webp" onChange={(e) => e.target.files?.[0] && upload(`/movies/${id}/poster`, e.target.files[0])} />
            </label>
            <label className="btn">
              {t('moviesAdmin.uploadImage')}
              <input type="file" hidden accept="image/jpeg,image/png,image/webp" onChange={(e) => e.target.files?.[0] && upload(`/movies/${id}/media/upload`, e.target.files[0], { type: 'IMAGE' })} />
            </label>
            <label className="btn">
              {t('moviesAdmin.uploadTrailer')}
              <input type="file" hidden accept="video/mp4,video/webm" onChange={(e) => e.target.files?.[0] && upload(`/movies/${id}/media/upload`, e.target.files[0], { type: 'TRAILER' })} />
            </label>
          </div>
          <form
            className="row"
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await api.post(`/movies/${id}/media`, mediaUrlInput);
                setMediaUrlInput({ ...mediaUrlInput, url: '' });
                void qc.invalidateQueries({ queryKey: ['admin-movie', id] });
              } catch (err) {
                toast.error(err);
              }
            }}
          >
            <select className="input" style={{ width: 'auto' }} value={mediaUrlInput.type} onChange={(e) => setMediaUrlInput({ ...mediaUrlInput, type: e.target.value })} aria-label={t('moviesAdmin.mediaType')}>
              {['POSTER', 'IMAGE', 'TRAILER'].map((x) => (
                <option key={x} value={x}>
                  {t(`mediaType.${x}`)}
                </option>
              ))}
            </select>
            <input className="input ltr" style={{ flex: 1 }} type="url" placeholder="https://" value={mediaUrlInput.url} onChange={(e) => setMediaUrlInput({ ...mediaUrlInput, url: e.target.value })} aria-label={t('moviesAdmin.externalUrl')} required />
            <button className="btn">{t('moviesAdmin.addUrl')}</button>
          </form>
          <div className="grid-3">
            {m.media?.map((md) => (
              <div key={md.id} className="panel flat stack" style={{ ['--space' as string]: '0.4rem' }}>
                {md.type === 'TRAILER' ? (
                  md.mimeType ? <video src={mediaUrl(md.url)} controls style={{ width: '100%', borderRadius: 6 }} /> : <a href={md.url} target="_blank" rel="noreferrer" className="ltr">{md.url}</a>
                ) : (
                  <img src={mediaUrl(md.url)} alt="" style={{ width: '100%', aspectRatio: md.type === 'POSTER' ? '2/3' : '16/9', objectFit: 'cover', borderRadius: 6 }} />
                )}
                <div className="row between">
                  <span className="badge">{t(`mediaType.${md.type}`)}</span>
                  <button
                    className="btn sm danger"
                    onClick={async () => {
                      await api.del(`/movies/${id}/media/${md.id}`).catch(toast.error);
                      void qc.invalidateQueries({ queryKey: ['admin-movie', id] });
                    }}
                  >
                    {t('common.delete')}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
      {publishing && m && (
        <ConfirmDialog
          title={m.isPublished ? t('moviesAdmin.unpublish') : t('moviesAdmin.publish')}
          confirmLabel={m.isPublished ? t('moviesAdmin.unpublish') : t('moviesAdmin.publish')}
          onClose={() => setPublishing(false)}
          onConfirm={async () => {
            await api.post(`/movies/${id}/publish`, { isPublished: !m.isPublished, notifyCustomers: !m.isPublished && notify });
            void qc.invalidateQueries({ queryKey: ['admin-movie', id] });
          }}
        >
          {!m.isPublished && (
            <label className="check">
              <input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} />
              {t('moviesAdmin.notifyNewMovie')}
            </label>
          )}
        </ConfirmDialog>
      )}
    </div>
  );
}

interface HallLite {
  id: string;
  nameEn: string;
  nameAr: string;
}
interface FormatLite {
  id: string;
  nameEn: string;
  nameAr: string;
  code: string;
}

export function ShowtimesAdmin() {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const params = new URLSearchParams(window.location.search);
  const [filters, setFilters] = useState({ movieId: params.get('movieId') ?? '', status: 'SCHEDULED', from: cinemaDay(new Date()) });
  const [page, setPage] = useState(1);
  const list = useQuery({
    queryKey: ['admin-showtimes', filters, page],
    queryFn: () => api.get<Paginated<Showtime & { _count: { bookingSeats: number } }>>(`/showtimes/admin/list${qs({ ...filters, from: filters.from ? new Date(filters.from).toISOString() : undefined, page })}`),
  });
  const movies = useQuery({ queryKey: ['admin-movie-options'], queryFn: () => api.get<Paginated<Movie>>('/movies/admin/list?pageSize=100') });
  const halls = useQuery({ queryKey: ['halls'], queryFn: () => api.get<HallLite[]>('/halls') });
  const formats = useQuery({ queryKey: ['formats'], queryFn: () => api.get<FormatLite[]>('/showtimes/formats') });
  const [editing, setEditing] = useState<Showtime | 'new' | null>(null);
  const [form, setForm] = useState({ movieId: '', hallId: '', formatId: '', startsAt: '', cleaningBufferMin: '', bookingCutoffMin: '', audioLanguage: '', subtitleLanguage: '' });
  const [error, setError] = useState<unknown>(null);
  const [cancelling, setCancelling] = useState<Showtime | null>(null);
  const [resolution, setResolution] = useState<'REFUND' | 'WALLET_CREDIT'>('WALLET_CREDIT');
  const refresh = () => void qc.invalidateQueries({ queryKey: ['admin-showtimes'] });

  const open = (s: Showtime | 'new') => {
    setError(null);
    setEditing(s);
    setForm(
      s === 'new'
        ? { movieId: filters.movieId, hallId: halls.data?.[0]?.id ?? '', formatId: formats.data?.[0]?.id ?? '', startsAt: '', cleaningBufferMin: '', bookingCutoffMin: '', audioLanguage: '', subtitleLanguage: '' }
        : {
            movieId: s.movieId,
            hallId: s.hallId,
            formatId: s.format?.id ?? '',
            startsAt: toLocalInput(s.startsAt),
            cleaningBufferMin: String(s.cleaningBufferMin ?? ''),
            bookingCutoffMin: String(s.bookingCutoffMin ?? ''),
            audioLanguage: s.audioLanguage ?? '',
            subtitleLanguage: s.subtitleLanguage ?? '',
          },
    );
  };

  const submit = async () => {
    const body = {
      movieId: form.movieId,
      hallId: form.hallId,
      formatId: form.formatId,
      startsAt: fromLocalInput(form.startsAt),
      cleaningBufferMin: form.cleaningBufferMin === '' ? undefined : Number(form.cleaningBufferMin),
      bookingCutoffMin: form.bookingCutoffMin === '' ? undefined : Number(form.bookingCutoffMin),
      audioLanguage: form.audioLanguage || undefined,
      subtitleLanguage: form.subtitleLanguage || undefined,
    };
    try {
      if (editing === 'new') await api.post('/showtimes', body);
      else if (editing) await api.patch(`/showtimes/${editing.id}`, body);
      setEditing(null);
      refresh();
    } catch (e) {
      setError(e);
    }
  };

  return (
    <>
      <div className="page-head">
        <h1>{t('admin.nav.showtimes')}</h1>
        <button className="btn primary" onClick={() => open('new')}>
          {t('showtimesAdmin.add')}
        </button>
      </div>
      <div className="row" style={{ marginBlockEnd: '1rem' }}>
        <select className="input" style={{ width: 'auto' }} value={filters.movieId} onChange={(e) => setFilters({ ...filters, movieId: e.target.value })} aria-label={t('fields.movie')}>
          <option value="">{t('movies.anyMovie')}</option>
          {movies.data?.items.map((m) => (
            <option key={m.id} value={m.id}>
              {movieTitle(m)}
            </option>
          ))}
        </select>
        <select className="input" style={{ width: 'auto' }} value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })} aria-label={t('common.status')}>
          <option value="">{t('common.all')}</option>
          {['SCHEDULED', 'CANCELLED', 'COMPLETED'].map((s) => (
            <option key={s} value={s}>
              {t(`showtimeStatus.${s}`)}
            </option>
          ))}
        </select>
        <select className="input" style={{ width: 'auto' }} value={filters.from} onChange={(e) => setFilters({ ...filters, from: e.target.value })} aria-label={t('fields.from')}>
          <option value="">{t('common.all')}</option>
          {nextDays(1).map((d) => (
            <option key={d} value={d}>
              {t('showtimesAdmin.fromToday')}
            </option>
          ))}
        </select>
      </div>
      {list.isLoading || !list.data ? (
        <Spinner />
      ) : !list.data.items.length ? (
        <Empty title={t('common.nothingYet')} />
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>{t('booking.showtime')}</th>
                <th>{t('fields.movie')}</th>
                <th>{t('fields.hall')}</th>
                <th>{t('fields.format')}</th>
                <th>{t('showtimesAdmin.sold')}</th>
                <th>{t('common.status')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {list.data.items.map((s) => (
                <tr key={s.id}>
                  <td>
                    {dateTime(s.startsAt)} – <span className="num">{time(s.endsAt)}</span>
                  </td>
                  <td>{movieTitle(s.movie)}</td>
                  <td>{s.hall && localized(s.hall, 'name')}</td>
                  <td>{s.format && localized(s.format, 'name')}</td>
                  <td>{s._count.bookingSeats}</td>
                  <td>
                    <StatusBadge status={s.status} group="showtimeStatus" />
                  </td>
                  <td>
                    {s.status === 'SCHEDULED' && (
                      <div className="row" style={{ flexWrap: 'nowrap' }}>
                        <button className="btn sm" onClick={() => open(s)}>
                          {t('common.edit')}
                        </button>
                        <button className="btn sm danger" onClick={() => setCancelling(s)}>
                          {t('showtimesAdmin.cancel')}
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
      {list.data && <Pagination page={page} totalPages={list.data.totalPages} onChange={setPage} />}
      {editing && (
        <Modal title={editing === 'new' ? t('showtimesAdmin.add') : t('common.edit')} onClose={() => setEditing(null)} wide>
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            <div className="form-grid">
              <Field label={t('fields.movie')}>
                <select className="input" value={form.movieId} onChange={(e) => setForm({ ...form, movieId: e.target.value })} required>
                  <option value="">—</option>
                  {movies.data?.items.map((m) => (
                    <option key={m.id} value={m.id}>
                      {movieTitle(m)} ({m.durationMinutes} {t('common.minutes')})
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t('fields.hall')}>
                <select className="input" value={form.hallId} onChange={(e) => setForm({ ...form, hallId: e.target.value })} required>
                  {halls.data?.map((h) => (
                    <option key={h.id} value={h.id}>
                      {localized(h, 'name')}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t('fields.format')}>
                <select className="input" value={form.formatId} onChange={(e) => setForm({ ...form, formatId: e.target.value })} required>
                  {formats.data?.map((f) => (
                    <option key={f.id} value={f.id}>
                      {localized(f, 'name')}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t('fields.startsAt')} hint={t('showtimesAdmin.endHint')}>
                <input className="input" type="datetime-local" value={form.startsAt} onChange={(e) => setForm({ ...form, startsAt: e.target.value })} required />
              </Field>
              <Field label={t('showtimesAdmin.buffer')}>
                <input className="input" type="number" min={0} max={120} value={form.cleaningBufferMin} onChange={(e) => setForm({ ...form, cleaningBufferMin: e.target.value })} placeholder={t('showtimesAdmin.defaultValue')} />
              </Field>
              <Field label={t('showtimesAdmin.cutoff')}>
                <input className="input" type="number" min={0} max={240} value={form.bookingCutoffMin} onChange={(e) => setForm({ ...form, bookingCutoffMin: e.target.value })} placeholder={t('showtimesAdmin.defaultValue')} />
              </Field>
              <Field label={t('movies.audio')}>
                <input className="input" value={form.audioLanguage} onChange={(e) => setForm({ ...form, audioLanguage: e.target.value })} />
              </Field>
              <Field label={t('movies.subtitles')}>
                <input className="input" value={form.subtitleLanguage} onChange={(e) => setForm({ ...form, subtitleLanguage: e.target.value })} />
              </Field>
            </div>
            <ErrorBox error={error} />
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <button className="btn primary">{t('common.save')}</button>
            </div>
          </form>
        </Modal>
      )}
      {cancelling && (
        <ConfirmDialog
          title={t('showtimesAdmin.cancelTitle')}
          body={t('showtimesAdmin.cancelBody', { movie: movieTitle(cancelling.movie), time: dateTime(cancelling.startsAt) })}
          confirmLabel={t('showtimesAdmin.cancel')}
          danger
          requireReason
          onClose={() => setCancelling(null)}
          onConfirm={async (reason) => {
            const r = await api.post<{ cancelledBookings: number; refunded: number; walletCredited: number }>(`/showtimes/${cancelling.id}/cancel`, { reason, resolution });
            toast.show(t('showtimesAdmin.cancelledToast', r), 'ok');
            refresh();
          }}
        >
          <Field label={t('showtimesAdmin.resolution')}>
            <select className="input" value={resolution} onChange={(e) => setResolution(e.target.value as typeof resolution)}>
              <option value="WALLET_CREDIT">{t('showtimesAdmin.walletCredit')}</option>
              <option value="REFUND">{t('showtimesAdmin.fullRefund')}</option>
            </select>
          </Field>
        </ConfirmDialog>
      )}
    </>
  );
}

interface LayoutSeat {
  id: string;
  label: string;
  number: number;
  isActive: boolean;
  globallyBlocked: boolean;
  blockReason: string | null;
}
interface HallLayout {
  id: string;
  nameEn: string;
  nameAr: string;
  levels: { id: string; code: string; nameEn: string; nameAr: string; sections: { id: string; code: string; seats: LayoutSeat[] }[] }[];
}

export function HallsAdmin() {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const halls = useQuery({ queryKey: ['admin-halls'], queryFn: () => api.get<HallLite[]>('/halls/admin/all') });
  const [hallId, setHallId] = useState<string | null>(null);
  const activeHall = hallId ?? halls.data?.[0]?.id;
  const layout = useQuery({ queryKey: ['hall-layout', activeHall], queryFn: () => api.get<HallLayout>(`/halls/${activeHall}/layout`), enabled: Boolean(activeHall) });
  const upcoming = useQuery({ queryKey: ['bo-showtimes-all'], queryFn: () => api.get<Showtime[]>('/showtimes?days=14') });
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [scope, setScope] = useState<string>('ALL');
  const [reason, setReason] = useState('');
  const blocks = useQuery({
    queryKey: ['seat-blocks', scope],
    queryFn: () => api.get<{ id: string; reason: string | null; showtimeId: string | null; seat: { label: string }; createdBy?: { name: string } | null }[]>(`/halls/seat-blocks${scope !== 'ALL' ? `?showtimeId=${scope}` : ''}`),
  });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['hall-layout'] });
    void qc.invalidateQueries({ queryKey: ['seat-blocks'] });
  };

  return (
    <>
      <div className="page-head">
        <h1>{t('admin.nav.halls')}</h1>
        <select className="input" style={{ width: 'auto' }} value={activeHall ?? ''} onChange={(e) => setHallId(e.target.value)} aria-label={t('fields.hall')}>
          {halls.data?.map((h) => (
            <option key={h.id} value={h.id}>
              {localized(h, 'name')}
            </option>
          ))}
        </select>
      </div>
      <p className="muted">{t('hallsAdmin.hint')}</p>
      {layout.isLoading || !layout.data ? (
        <Spinner />
      ) : (
        <div className="auditorium stack">
          {layout.data.levels.map((l) => (
            <div key={l.id} className={l.code === 'BALCONY' ? 'balcony-rail' : ''}>
              <h3>
                {localized(l, 'name')} <small className="muted">({l.sections.reduce((n, s) => n + s.seats.length, 0)})</small>
              </h3>
              <div className="seat-scroller">
                <div className="seat-rows" style={{ ['--seat-size' as string]: '16px' }}>
                  {l.sections.map((s) => (
                    <div key={s.id} className="seat-row">
                      <span className="row-label">{s.code}</span>
                      <div className="seats">
                        {s.seats.map((seat) => (
                          <button
                            key={seat.id}
                            className={`seat ${picked.has(seat.id) ? 'selected' : seat.globallyBlocked || !seat.isActive ? 'blocked' : 'available'}`}
                            title={seat.label + (seat.blockReason ? `: ${seat.blockReason}` : '')}
                            aria-pressed={picked.has(seat.id)}
                            aria-label={seat.label}
                            onClick={() =>
                              setPicked((p) => {
                                const n = new Set(p);
                                if (n.has(seat.id)) n.delete(seat.id);
                                else n.add(seat.id);
                                return n;
                              })
                            }
                          >
                            {seat.number}
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
      <section className="panel stack" style={{ marginBlockStart: '1rem' }}>
        <h3>{t('hallsAdmin.blockTitle', { count: picked.size })}</h3>
        <div className="form-grid">
          <Field label={t('hallsAdmin.scope')}>
            <select className="input" value={scope} onChange={(e) => setScope(e.target.value)}>
              <option value="ALL">{t('hallsAdmin.allShowtimes')}</option>
              {upcoming.data?.map((s) => (
                <option key={s.id} value={s.id}>
                  {dateTime(s.startsAt)} — {movieTitle(s.movie)}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t('common.reason')}>
            <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
        </div>
        <div className="row">
          <button
            className="btn primary"
            disabled={!picked.size}
            onClick={async () => {
              try {
                const r = await api.post<{ blocked: number; affectedSoldSeats: number }>('/halls/seat-blocks', {
                  seatIds: [...picked],
                  reason: reason || undefined,
                  ...(scope === 'ALL' ? { allShowtimes: true } : { showtimeId: scope }),
                });
                toast.show(t('hallsAdmin.blocked', r), 'ok');
                setPicked(new Set());
                refresh();
              } catch (e) {
                toast.error(e);
              }
            }}
          >
            {t('hallsAdmin.block')}
          </button>
          <button className="btn ghost" onClick={() => setPicked(new Set())} disabled={!picked.size}>
            {t('seats.clear')}
          </button>
        </div>
        <h4>{t('hallsAdmin.currentBlocks')}</h4>
        {!blocks.data?.length ? (
          <p className="muted">{t('hallsAdmin.noBlocks')}</p>
        ) : (
          <div className="chips">
            {blocks.data.map((b) => (
              <span key={b.id} className="chip" style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                {b.seat.label} {b.showtimeId ? '' : `(${t('hallsAdmin.all')})`}
                <button className="btn ghost sm" style={{ minHeight: 20, padding: 0 }} aria-label={t('hallsAdmin.unblock')} onClick={async () => (await api.del(`/halls/seat-blocks/${b.id}`).catch(toast.error), refresh())}>
                  ✕
                </button>
              </span>
            ))}
          </div>
        )}
      </section>
    </>
  );
}
