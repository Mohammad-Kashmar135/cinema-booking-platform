import { useQuery } from '@tanstack/react-query';
import { motion, useReducedMotion } from 'framer-motion';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { api, mediaUrl, qs } from '../lib/api';
import { cinemaDay, dayNum, localized, monthShort, nextDays, shortDate, time, weekday } from '../lib/format';
import type { Genre, Movie, Paginated, Showtime } from '../lib/types';
import { Empty, ErrorBox, Pagination, Poster, PosterCard, Spinner, StatusBadge } from '../components/ui';

const gridVariants = { show: { transition: { staggerChildren: 0.035 } } };
const cardVariants = { hidden: { opacity: 0, y: 14 }, show: { opacity: 1, y: 0, transition: { duration: 0.35, ease: 'easeOut' as const } } };

/** The results grid fades/rises in with a light stagger each time the filtered list changes. */
function MovieGrid({ movies }: { movies: Movie[] }) {
  const { t } = useTranslation();
  const reduced = useReducedMotion();
  if (reduced) {
    return (
      <div className="poster-grid">
        {movies.map((m) => (
          <PosterCard key={m.id} movie={m} meta={<>{t(`movieStatus.${m.status}`)} — {m.durationMinutes} {t('common.minutes')}</>} />
        ))}
      </div>
    );
  }
  return (
    <motion.div className="poster-grid" key={movies.map((m) => m.id).join(',')} initial="hidden" animate="show" variants={gridVariants}>
      {movies.map((m) => (
        <motion.div key={m.id} variants={cardVariants} whileHover={{ y: -4 }}>
          <PosterCard movie={m} meta={<>{t(`movieStatus.${m.status}`)} — {m.durationMinutes} {t('common.minutes')}</>} />
        </motion.div>
      ))}
    </motion.div>
  );
}

export function MoviesPage() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const page = Number(params.get('page') ?? 1);
  const filters = {
    search: params.get('search') ?? '',
    status: params.get('status') ?? '',
    genreId: params.get('genreId') ?? '',
    language: params.get('language') ?? '',
    date: params.get('date') ?? '',
  };
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    next.delete('page');
    setParams(next, { replace: true });
  };
  const genres = useQuery({ queryKey: ['genres'], queryFn: () => api.get<Genre[]>('/genres') });
  const movies = useQuery({
    queryKey: ['movies', filters, page],
    queryFn: () => api.get<Paginated<Movie>>(`/movies${qs({ ...filters, page, pageSize: 24 })}`),
  });

  return (
    <main className="container">
      <div className="page-head">
        <h1>{t('movies.title')}</h1>
      </div>
      <div className="filters" role="search">
        <input className="input" placeholder={t('home.searchPlaceholder')} defaultValue={filters.search} onChange={(e) => set('search', e.target.value)} aria-label={t('common.search')} />
        <select className="input" value={filters.status} onChange={(e) => set('status', e.target.value)} aria-label={t('movies.status')}>
          <option value="">{t('movies.anyStatus')}</option>
          {['AVAILABLE', 'COMING_SOON', 'FINISHED'].map((s) => (
            <option key={s} value={s}>
              {t(`movieStatus.${s}`)}
            </option>
          ))}
        </select>
        <select className="input" value={filters.genreId} onChange={(e) => set('genreId', e.target.value)} aria-label={t('movies.genre')}>
          <option value="">{t('movies.anyGenre')}</option>
          {genres.data?.map((g) => (
            <option key={g.id} value={g.id}>
              {localized(g, 'name')}
            </option>
          ))}
        </select>
        <select className="input" value={filters.date} onChange={(e) => set('date', e.target.value)} aria-label={t('movies.date')}>
          <option value="">{t('movies.anyDate')}</option>
          {nextDays(7).map((d) => (
            <option key={d} value={d}>
              {weekday(`${d}T12:00:00Z`)} {dayNum(`${d}T12:00:00Z`)} {monthShort(`${d}T12:00:00Z`)}
            </option>
          ))}
        </select>
      </div>
      {movies.isLoading ? (
        <Spinner />
      ) : movies.error ? (
        <ErrorBox error={movies.error} />
      ) : !movies.data?.items.length ? (
        <Empty title={t('movies.none')}>
          <p>{t('movies.noneHint')}</p>
        </Empty>
      ) : (
        <>
          <MovieGrid movies={movies.data.items} />
          <Pagination page={page} totalPages={movies.data.totalPages} onChange={(p) => setParams((prev) => { const n = new URLSearchParams(prev); n.set('page', String(p)); return n; })} />
        </>
      )}
    </main>
  );
}

function embedUrl(url: string): string | null {
  const yt = /(?:youtube\.com\/watch\?v=|youtu\.be\/)([\w-]{6,})/.exec(url);
  if (yt) return `https://www.youtube-nocookie.com/embed/${yt[1]}`;
  const vimeo = /vimeo\.com\/(\d+)/.exec(url);
  if (vimeo) return `https://player.vimeo.com/video/${vimeo[1]}`;
  return null;
}

export function MovieDetailPage() {
  const { t, i18n } = useTranslation();
  const { id } = useParams();
  const { data: movie, isLoading, error } = useQuery({ queryKey: ['movie', id], queryFn: () => api.get<Movie>(`/movies/${id}`) });
  const days = useMemo(() => {
    const set = new Set((movie?.showtimes ?? []).map((s) => cinemaDay(s.startsAt)));
    return [...set];
  }, [movie]);
  const [day, setDay] = useState<string | null>(null);
  const activeDay = day ?? days[0];
  const [showTrailer, setShowTrailer] = useState(false);

  if (isLoading) return <Spinner />;
  if (error || !movie) return <main className="container"><ErrorBox error={error} /></main>;

  const ar = i18n.language === 'ar';
  const desc = ar ? movie.descriptionAr || movie.description : movie.description;
  const shows = (movie.showtimes ?? []).filter((s) => cinemaDay(s.startsAt) === activeDay);
  const trailers = [movie.trailerUrl, ...(movie.media ?? []).filter((m) => m.type === 'TRAILER').map((m) => m.url)].filter(Boolean) as string[];
  const images = (movie.media ?? []).filter((m) => m.type === 'IMAGE');
  const trailer = trailers[0];
  const embed = trailer ? embedUrl(trailer) : null;

  return (
    <main className="container">
      <div className="movie-hero">
        <Poster movie={movie} />
        <div>
          <h1 className="movie-title">{ar ? movie.titleAr || movie.title : movie.title}</h1>
          {movie.originalTitle && movie.originalTitle !== movie.title && <div className="muted">{movie.originalTitle}</div>}
          <div className="facts">
            <StatusBadge status={movie.status} group="movieStatus" />
            {movie.ageRating && <span className="badge">{movie.ageRating}</span>}
            <span className="badge">
              {movie.durationMinutes} {t('common.minutes')}
            </span>
            {movie.genres?.map((g) => (
              <span key={g.genre.id} className="badge">
                {localized(g.genre, 'name')}
              </span>
            ))}
          </div>
          <p>{desc}</p>
          <dl className="kv">
            {movie.director && (
              <>
                <dt>{t('movies.director')}</dt>
                <dd>{movie.director}</dd>
              </>
            )}
            {movie.cast?.length ? (
              <>
                <dt>{t('movies.cast')}</dt>
                <dd>{movie.cast.join(t('common.listSeparator'))}</dd>
              </>
            ) : null}
            {movie.originalLanguage && (
              <>
                <dt>{t('movies.originalLanguage')}</dt>
                <dd>{movie.originalLanguage}</dd>
              </>
            )}
            {movie.audioLanguage && (
              <>
                <dt>{t('movies.audio')}</dt>
                <dd>{movie.audioLanguage}</dd>
              </>
            )}
            {movie.subtitleLanguages?.length ? (
              <>
                <dt>{t('movies.subtitles')}</dt>
                <dd>{movie.subtitleLanguages.join(t('common.listSeparator'))}</dd>
              </>
            ) : null}
            {movie.releaseDate && (
              <>
                <dt>{t('movies.releaseDate')}</dt>
                <dd>{shortDate(movie.releaseDate)}</dd>
              </>
            )}
          </dl>
          {movie.ageRating && <p className="alert warn" style={{ marginBlockStart: '1rem' }}>{t('movies.ageWarning', { rating: movie.ageRating })}</p>}
          {trailer && (
            <button className="btn" style={{ marginBlockStart: '1rem' }} onClick={() => setShowTrailer((s) => !s)}>
              {showTrailer ? t('movies.hideTrailer') : t('movies.watchTrailer')}
            </button>
          )}
          {showTrailer && trailer && (
            <div style={{ marginBlockStart: '1rem', aspectRatio: '16/9' }}>
              {embed ? (
                <iframe src={embed} title={t('movies.trailer')} style={{ width: '100%', height: '100%', border: 0, borderRadius: 10 }} allow="encrypted-media; picture-in-picture" allowFullScreen />
              ) : (
                <video src={mediaUrl(trailer)} controls style={{ width: '100%', borderRadius: 10 }} />
              )}
            </div>
          )}
        </div>
      </div>

      {images.length > 0 && (
        <section className="section">
          <h2>{t('movies.gallery')}</h2>
          <div className="poster-rail" style={{ gridAutoColumns: 'clamp(220px, 32vw, 360px)' }}>
            {images.map((m) => (
              <img key={m.id} src={mediaUrl(m.url)} alt={m.caption ?? ''} loading="lazy" style={{ borderRadius: 8, aspectRatio: '16/9', objectFit: 'cover' }} />
            ))}
          </div>
        </section>
      )}

      <section className="section" id="showtimes">
        <h2>{t('movies.showtimes')}</h2>
        {!movie.bookable && movie.status !== 'AVAILABLE' ? (
          <p className="muted">{movie.status === 'COMING_SOON' ? t('movies.bookingOpensSoon') : t('movies.bookingClosed')}</p>
        ) : days.length === 0 ? (
          <p className="muted">{t('movies.noShowtimes')}</p>
        ) : (
          <>
            <div className="day-strip" role="group" aria-label={t('movies.pickDay')}>
              {days.map((d) => (
                <button key={d} className="day" aria-pressed={d === activeDay} onClick={() => setDay(d)}>
                  <span>{weekday(`${d}T12:00:00Z`)}</span>
                  <strong>{dayNum(`${d}T12:00:00Z`)}</strong>
                  <span className="muted">{monthShort(`${d}T12:00:00Z`)}</span>
                </button>
              ))}
            </div>
            <div className="times">
              {shows.map((s: Showtime) => (
                <Link key={s.id} to={`/showtimes/${s.id}`} className="stub" aria-disabled={!movie.bookable}>
                  <strong>{time(s.startsAt)}</strong>
                  <small>
                    {s.format ? localized(s.format, 'name') : ''} {s.hall ? `— ${localized(s.hall, 'name')}` : ''}
                  </small>
                  {(s.audioLanguage || s.subtitleLanguage) && (
                    <small>
                      {s.audioLanguage}
                      {s.subtitleLanguage ? ` / ${t('movies.subtitlesShort')} ${s.subtitleLanguage}` : ''}
                    </small>
                  )}
                </Link>
              ))}
            </div>
          </>
        )}
      </section>
    </main>
  );
}
