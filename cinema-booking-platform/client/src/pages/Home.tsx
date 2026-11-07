import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router-dom';
import { api, mediaUrl } from '../lib/api';
import { localized, shortDate } from '../lib/format';
import type { Banner, Movie } from '../lib/types';
import { ErrorBox, PosterCard, Spinner } from '../components/ui';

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
  const b = banners[i];
  if (!b) return null;
  const link = bannerLink(b);
  return (
    <section className="hero" aria-roledescription="carousel">
      <div className="hero-bg" style={{ backgroundImage: `url("${mediaUrl(b.imageUrl)}")` }} />
      <div className="hero-curtain left" aria-hidden="true" />
      <div className="hero-curtain right" aria-hidden="true" />
      <div className="container hero-content">
        <h1>{localized(b, 'title')}</h1>
        {localized(b, 'description') && <p>{localized(b, 'description')}</p>}
        {link && (
          <Link to={link} className="btn primary lg">
            {b.showtimeId ? t('home.bookNow') : t('home.seeShowtimes')}
          </Link>
        )}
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

        <section className="section">
          <div className="section-head">
            <h2>{t('home.nowShowing')}</h2>
            <Link to="/movies?status=AVAILABLE" className="muted">
              {t('home.seeAll')}
            </Link>
          </div>
          {data.currentlyShowing.length ? (
            <div className="poster-rail">
              {data.currentlyShowing.map((m) => (
                <PosterCard key={m.id} movie={m} meta={`${m.durationMinutes} ${t('common.minutes')}`} />
              ))}
            </div>
          ) : (
            <p className="muted">{t('home.nothingNow')}</p>
          )}
        </section>

        {data.banners.middle.length > 0 && <div className="section"><BannerStrip banners={data.banners.middle} /></div>}

        {data.mostWatched.length > 0 && (
          <section className="section">
            <div className="section-head">
              <h2>{t('home.mostWatched')}</h2>
            </div>
            <div className="poster-rail">
              {data.mostWatched.map((m, i) => (
                <PosterCard key={m.id} movie={m} rank={i + 1} meta={t('home.ticketsSold', { count: m.ticketsSold ?? 0 })} />
              ))}
            </div>
          </section>
        )}

        <section className="section">
          <div className="section-head">
            <h2>{t('home.comingSoon')}</h2>
            <Link to="/movies?status=COMING_SOON" className="muted">
              {t('home.seeAll')}
            </Link>
          </div>
          {data.upcoming.length ? (
            <div className="poster-rail">
              {data.upcoming.map((m) => (
                <PosterCard key={m.id} movie={m} meta={m.releaseDate ? t('home.releases', { date: shortDate(m.releaseDate) }) : undefined} />
              ))}
            </div>
          ) : (
            <p className="muted">{t('home.nothingSoon')}</p>
          )}
        </section>

        {data.banners.bottom.length > 0 && <div className="section"><BannerStrip banners={data.banners.bottom} /></div>}
      </div>
    </main>
  );
}
