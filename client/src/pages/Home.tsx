import { useQuery } from '@tanstack/react-query';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router-dom';
import { api, mediaUrl } from '../lib/api';
import { localized, shortDate } from '../lib/format';
import type { Banner, Movie } from '../lib/types';
import { ErrorBox, PosterCard, Spinner } from '../components/ui';

const HeroScene = lazy(() => import('../components/HeroScene'));

/** Fades a section up into view the first time it's scrolled to; a no-op under prefers-reduced-motion. */
function Reveal({ children, delay = 0 }: { children: ReactNode; delay?: number }) {
  const reduced = useReducedMotion();
  if (reduced) return <>{children}</>;
  return (
    <motion.div initial={{ opacity: 0, y: 18 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, margin: '-80px' }} transition={{ duration: 0.5, delay, ease: 'easeOut' }}>
      {children}
    </motion.div>
  );
}

interface RailItem {
  movie: Movie;
  rank?: number;
  meta?: ReactNode;
}

/** A poster rail whose cards fade/rise in with a short stagger as it scrolls into view. */
function PosterRail({ items }: { items: RailItem[] }) {
  const reduced = useReducedMotion();
  if (reduced) {
    return (
      <div className="poster-rail">
        {items.map(({ movie, rank, meta }) => (
          <PosterCard key={movie.id} movie={movie} rank={rank} meta={meta} />
        ))}
      </div>
    );
  }
  return (
    <motion.div className="poster-rail" initial="hidden" whileInView="show" viewport={{ once: true, margin: '-60px' }} variants={{ show: { transition: { staggerChildren: 0.06 } } }}>
      {items.map(({ movie, rank, meta }) => (
        <motion.div key={movie.id} variants={{ hidden: { opacity: 0, y: 16 }, show: { opacity: 1, y: 0, transition: { duration: 0.4, ease: 'easeOut' } } }} whileHover={{ y: -4 }}>
          <PosterCard movie={movie} rank={rank} meta={meta} />
        </motion.div>
      ))}
    </motion.div>
  );
}

interface HomeData {
  hero: Banner[];
  banners: { top: Banner[]; middle: Banner[]; bottom: Banner[] };
  currentlyShowing: Movie[];
  upcoming: Movie[];
  mostWatched: Movie[];
}

const bannerLink = (b: Banner) => (b.showtimeId ? `/showtimes/${b.showtimeId}` : b.movieId ? `/movies/${b.movieId}` : null);

function Hero({ banners }: { banners: Banner[] }) {
  const { t } = useTranslation();
  const [i, setI] = useState(0);
  useEffect(() => {
    if (banners.length < 2) return;
    const id = setInterval(() => setI((x) => (x + 1) % banners.length), 8000);
    return () => clearInterval(id);
  }, [banners.length]);
  const reduced = useReducedMotion();
  const b = banners[i];
  if (!b) return null;
  const link = bannerLink(b);
  return (
    <section className="hero" aria-roledescription="carousel">
      <div className="hero-bg" style={{ backgroundImage: `url("${mediaUrl(b.imageUrl)}")` }} />
      <Suspense fallback={null}>
        <HeroScene className="hero-scene" />
      </Suspense>
      <div className="hero-curtain left" aria-hidden="true" />
      <div className="hero-curtain right" aria-hidden="true" />
      <div className="container hero-content">
        <AnimatePresence mode="wait">
          <motion.div
            key={b.id}
            initial={reduced ? false : { opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduced ? undefined : { opacity: 0 }}
            transition={{ duration: 0.45, ease: 'easeOut' }}
          >
            <h1>{localized(b, 'title')}</h1>
            {localized(b, 'description') && <p>{localized(b, 'description')}</p>}
            {link && (
              <Link to={link} className="btn primary lg">
                {b.showtimeId ? t('home.bookNow') : t('home.seeShowtimes')}
              </Link>
            )}
          </motion.div>
        </AnimatePresence>
        {banners.length > 1 && (
          <div className="hero-dots">
            {banners.map((x, idx) => (
              <button key={x.id} aria-label={localized(x, 'title')} aria-current={idx === i} onClick={() => setI(idx)} />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

function BannerStrip({ banners }: { banners: Banner[] }) {
  const { t } = useTranslation();
  if (!banners.length) return null;
  return (
    <div className="grid">
      {banners.map((b) => {
        const link = bannerLink(b);
        return (
          <div key={b.id} className="banner-strip">
            <img src={mediaUrl(b.imageUrl)} alt="" loading="lazy" />
            <div>
              <h3 style={{ margin: 0 }}>{localized(b, 'title')}</h3>
              <div className="muted">{localized(b, 'description')}</div>
            </div>
            {link && (
              <Link to={link} className="btn">
                {t('home.view')}
              </Link>
            )}
          </div>
        );
      })}
    </div>
  );
}

export default function HomePage() {
  const { t } = useTranslation();
  const { data, isLoading, error } = useQuery({ queryKey: ['homepage'], queryFn: () => api.get<HomeData>('/homepage') });
  const [search, setSearch] = useState('');
  const navigate = useNavigate();

  if (isLoading) return <Spinner />;
  if (error || !data) return <div className="container"><ErrorBox error={error} /></div>;

  return (
    <main style={{ paddingBlockStart: 0 }}>
      {data.hero.length > 0 ? (
        <Hero banners={data.hero} />
      ) : (
        <section className="container" style={{ paddingBlock: '3rem 1rem' }}>
          <h1>{t('home.fallbackTitle')}</h1>
        </section>
      )}

      <div className="container">
        <form
          className="row"
          role="search"
          style={{ marginBlockStart: '2rem' }}
          onSubmit={(e) => {
            e.preventDefault();
            navigate(`/movies?search=${encodeURIComponent(search)}`);
          }}
        >
          <input className="input" style={{ flex: 1, minWidth: 220 }} placeholder={t('home.searchPlaceholder')} value={search} onChange={(e) => setSearch(e.target.value)} aria-label={t('home.searchPlaceholder')} />
          <button className="btn">{t('common.search')}</button>
          <Link to="/movies" className="btn ghost">
            {t('home.allFilters')}
          </Link>
        </form>

        {data.banners.top.length > 0 && <div className="section"><BannerStrip banners={data.banners.top} /></div>}

        <Reveal>
          <section className="section">
            <div className="section-head">
              <h2>{t('home.nowShowing')}</h2>
              <Link to="/movies?status=AVAILABLE" className="muted">
                {t('home.seeAll')}
              </Link>
            </div>
            {data.currentlyShowing.length ? (
              <PosterRail items={data.currentlyShowing.map((m) => ({ movie: m, meta: `${m.durationMinutes} ${t('common.minutes')}` }))} />
            ) : (
              <p className="muted">{t('home.nothingNow')}</p>
            )}
          </section>
        </Reveal>

        {data.banners.middle.length > 0 && <div className="section"><BannerStrip banners={data.banners.middle} /></div>}

        {data.mostWatched.length > 0 && (
          <Reveal>
            <section className="section">
              <div className="section-head">
                <h2>{t('home.mostWatched')}</h2>
              </div>
              <PosterRail items={data.mostWatched.map((m, i) => ({ movie: m, rank: i + 1, meta: t('home.ticketsSold', { count: m.ticketsSold ?? 0 }) }))} />
            </section>
          </Reveal>
        )}

        <Reveal>
          <section className="section">
            <div className="section-head">
              <h2>{t('home.comingSoon')}</h2>
              <Link to="/movies?status=COMING_SOON" className="muted">
                {t('home.seeAll')}
              </Link>
            </div>
            {data.upcoming.length ? (
              <PosterRail items={data.upcoming.map((m) => ({ movie: m, meta: m.releaseDate ? t('home.releases', { date: shortDate(m.releaseDate) }) : undefined }))} />
            ) : (
              <p className="muted">{t('home.nothingSoon')}</p>
            )}
          </section>
        </Reveal>

        {data.banners.bottom.length > 0 && <div className="section"><BannerStrip banners={data.banners.bottom} /></div>}
      </div>
    </main>
  );
}
