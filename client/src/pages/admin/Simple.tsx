import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useToast } from '../../app/toast';
import { CrudPage, type FieldDef } from '../../components/CrudPage';
import { StatusBadge } from '../../components/ui';
import { api, mediaUrl } from '../../lib/api';
import { dateTime, localized, money, movieTitle } from '../../lib/format';
import type { Banner, Genre, Movie, Paginated, Showtime } from '../../lib/types';

function useMovieOptions() {
  const { data } = useQuery({ queryKey: ['admin-movie-options'], queryFn: () => api.get<Paginated<Movie>>('/movies/admin/list?pageSize=100') });
  return (data?.items ?? []).map((m) => ({ value: m.id, label: movieTitle(m) }));
}

export function GenresAdmin() {
  const { t } = useTranslation();
  const fields: FieldDef[] = [
    { name: 'slug', label: t('fields.slug'), required: true, ltr: true, hint: t('fields.slugHint') },
    { name: 'nameEn', label: t('fields.nameEn'), required: true },
    { name: 'nameAr', label: t('fields.nameAr'), required: true },
  ];
  return (
    <CrudPage<Genre & { _count?: { movies: number } }>
      title={t('admin.nav.genres')}
      queryKey={['admin-genres']}
      load={() => api.get('/genres')}
      fields={fields}
      columns={[
        { label: t('fields.name'), render: (g) => localized(g, 'name') },
        { label: t('fields.slug'), render: (g) => <span className="ltr">{g.slug}</span> },
        { label: t('admin.nav.movies'), render: (g) => g._count?.movies ?? 0 },
      ]}
      create={(p) => api.post('/genres', p)}
      update={(g, p) => api.patch(`/genres/${g.id}`, p)}
      remove={(g) => api.del(`/genres/${g.id}`)}
    />
  );
}

export function BannersAdmin() {
  const { t } = useTranslation();
  const toast = useToast();
  const movies = useMovieOptions();
  const fields: FieldDef[] = [
    { name: 'titleEn', label: t('fields.titleEn'), required: true },
    { name: 'titleAr', label: t('fields.titleAr'), required: true },
    { name: 'descriptionEn', label: t('fields.descriptionEn'), type: 'textarea' },
    { name: 'descriptionAr', label: t('fields.descriptionAr'), type: 'textarea' },
    { name: 'imageUrl', label: t('fields.imageUrl'), ltr: true, hint: t('fields.imageUrlHint'), span: true },
    { name: 'zone', label: t('fields.zone'), type: 'select', required: true, options: ['HERO', 'HOME_TOP', 'HOME_MIDDLE', 'HOME_BOTTOM'].map((v) => ({ value: v, label: t(`bannerZone.${v}`) })) },
    { name: 'movieId', label: t('fields.deepLinkMovie'), type: 'select', options: movies },
    { name: 'showtimeId', label: t('fields.deepLinkShowtime'), ltr: true, hint: t('fields.showtimeIdHint') },
    { name: 'startsAt', label: t('fields.startsAt'), type: 'datetime' },
    { name: 'endsAt', label: t('fields.endsAt'), type: 'datetime' },
    { name: 'sortOrder', label: t('fields.sortOrder'), type: 'number', min: 0 },
    { name: 'isActive', label: t('fields.active'), type: 'checkbox' },
  ];
  return (
    <CrudPage<Banner & { movie?: { title: string } | null }>
      title={t('admin.nav.banners')}
      queryKey={['admin-banners']}
      load={() => api.get('/homepage/banners')}
      fields={fields}
      defaults={{ zone: 'HERO', sortOrder: 0 }}
      columns={[
        { label: '', render: (b) => (b.imageUrl ? <img src={mediaUrl(b.imageUrl)} alt="" style={{ width: 72, height: 44, objectFit: 'cover', borderRadius: 4 }} /> : null) },
        { label: t('fields.title'), render: (b) => localized(b, 'title') },
        { label: t('fields.zone'), render: (b) => t(`bannerZone.${b.zone}`) },
        { label: t('fields.sortOrder'), render: (b) => b.sortOrder },
        { label: t('fields.period'), render: (b) => (b.startsAt || b.endsAt ? `${dateTime(b.startsAt)} – ${dateTime(b.endsAt)}` : t('fields.always')) },
        { label: t('common.status'), render: (b) => <StatusBadge status={b.isActive ? 'ACTIVE' : 'DISABLED'} /> },
      ]}
      create={(p) => api.post('/homepage/banners', p)}
      update={(b, p) => api.patch(`/homepage/banners/${b.id}`, { ...p, imageUrl: p.imageUrl ?? undefined })}
      remove={(b) => api.del(`/homepage/banners/${b.id}`)}
      rowActions={(b, refresh) => (
        <label className="btn sm">
          {t('fields.uploadImage')}
          <input
            type="file"
            hidden
            accept="image/jpeg,image/png,image/webp"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              const fd = new FormData();
              fd.append('file', f);
              try {
                await api.post(`/homepage/banners/${b.id}/image`, fd);
                refresh();
              } catch (err) {
                toast.error(err);
              }
            }}
          />
        </label>
      )}
    />
  );
}

interface Format {
  id: string;
  code: string;
  nameEn: string;
  nameAr: string;
  basePrice: number;
  isActive: boolean;
}

export function PricingAdmin() {
  const { t } = useTranslation();
  const movies = useMovieOptions();
  const formats = useQuery({ queryKey: ['admin-formats'], queryFn: () => api.get<Format[]>('/showtimes/formats/all') });
  const halls = useQuery({ queryKey: ['admin-halls'], queryFn: () => api.get<{ id: string; nameEn: string; nameAr: string; levels: { id: string; code: string; nameEn: string; nameAr: string; sections: { id: string; code: string }[] }[] }[]>('/halls/admin/all') });
  const levels = (halls.data ?? []).flatMap((h) => h.levels.map((l) => ({ value: l.id, label: `${localized(h, 'name')}: ${localized(l, 'name')}` })));
  const sections = (halls.data ?? []).flatMap((h) => h.levels.flatMap((l) => l.sections.map((s) => ({ value: s.id, label: `${localized(h, 'name')}: ${s.code}` }))));
  const formatFields: FieldDef[] = [
    { name: 'code', label: t('fields.code'), required: true, ltr: true, hint: t('fields.formatCodeHint') },
    { name: 'nameEn', label: t('fields.nameEn'), required: true },
    { name: 'nameAr', label: t('fields.nameAr'), required: true },
    { name: 'basePrice', label: t('fields.basePrice'), type: 'number', required: true, min: 0 },
    { name: 'isActive', label: t('fields.active'), type: 'checkbox' },
  ];
  const ruleFields: FieldDef[] = [
    { name: 'formatId', label: t('fields.format'), type: 'select', options: (formats.data ?? []).map((f) => ({ value: f.id, label: localized(f, 'name') })) },
    { name: 'movieId', label: t('fields.movie'), type: 'select', options: movies },
    { name: 'showtimeId', label: t('fields.showtimeId'), ltr: true },
    { name: 'levelId', label: t('fields.level'), type: 'select', options: levels },
    { name: 'sectionId', label: t('fields.section'), type: 'select', options: sections },
    { name: 'amount', label: t('fields.seatPrice'), type: 'number', required: true, min: 0 },
    { name: 'note', label: t('fields.note') },
    { name: 'isActive', label: t('fields.active'), type: 'checkbox' },
  ];
  type Rule = { id: string; amount: number; isActive: boolean; note: string | null; format?: Format | null; movie?: Movie | null; showtime?: Showtime | null; level?: { nameEn: string; nameAr: string } | null; section?: { code: string } | null };
  return (
    <>
      <CrudPage<Format>
        title={t('pricing.formats')}
        queryKey={['admin-formats']}
        load={() => api.get('/showtimes/formats/all')}
        fields={formatFields}
        columns={[
          { label: t('fields.code'), render: (f) => <span className="ltr">{f.code}</span> },
          { label: t('fields.name'), render: (f) => localized(f, 'name') },
          { label: t('fields.basePrice'), render: (f) => money(f.basePrice) },
          { label: t('common.status'), render: (f) => <StatusBadge status={f.isActive ? 'ACTIVE' : 'DISABLED'} /> },
        ]}
        create={(p) => api.post('/showtimes/formats', p)}
        update={(f, p) => api.patch(`/showtimes/formats/${f.id}`, p)}
      />
      <CrudPage<Rule>
        embedded
        title={t('pricing.rules')}
        intro={<p className="muted">{t('pricing.hierarchy')}</p>}
        queryKey={['admin-price-rules']}
        load={() => api.get('/showtimes/price-rules')}
        fields={ruleFields}
        columns={[
          {
            label: t('pricing.scope'),
            render: (r) => (r.showtime ? `${t('pricing.showtime')} ${dateTime(r.showtime.startsAt)}` : r.movie ? movieTitle(r.movie) : r.format ? localized(r.format, 'name') : '—'),
          },
          { label: t('pricing.appliesTo'), render: (r) => (r.section ? r.section.code : r.level ? localized(r.level, 'name') : t('pricing.allSeats')) },
          { label: t('fields.seatPrice'), render: (r) => money(r.amount) },
          { label: t('fields.note'), render: (r) => r.note },
          { label: t('common.status'), render: (r) => <StatusBadge status={r.isActive ? 'ACTIVE' : 'DISABLED'} /> },
        ]}
        create={(p) => api.post('/showtimes/price-rules', p)}
        update={(r, p) => api.patch(`/showtimes/price-rules/${r.id}`, { amount: p.amount, isActive: p.isActive, note: p.note ?? undefined })}
        remove={(r) => api.del(`/showtimes/price-rules/${r.id}`)}
      />
    </>
  );
}
