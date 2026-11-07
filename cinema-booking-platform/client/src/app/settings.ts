import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../lib/api';
import { setCinemaTimezone } from '../lib/format';
import type { PublicSettings } from '../lib/types';

export function usePublicSettings() {
  return useQuery({
    queryKey: ['settings', 'public'],
    queryFn: async () => {
      const s = await api.get<PublicSettings>('/settings/public');
      setCinemaTimezone(s.timezone);
      return s;
    },
    staleTime: 60_000,
  });
}

export function useCinemaName(): string {
  const { i18n } = useTranslation();
  const { data } = usePublicSettings();
  if (!data) return '';
  return i18n.language === 'ar' ? data.cinema.nameAr : data.cinema.nameEn;
}
