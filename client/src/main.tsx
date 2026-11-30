import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { useTranslation } from 'react-i18next';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import { AuthProvider } from './app/auth';
import { useCinemaName, usePublicSettings } from './app/settings';
import { ThemeProvider } from './app/theme';
import { ToastProvider } from './app/toast';
import { ApiError } from './lib/api';
import './i18n';
import './styles.css';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      refetchOnWindowFocus: false,
      retry: (count, err) => !(err instanceof ApiError && err.status < 500) && count < 2,
    },
  },
});

/** Keeps the document title in the active language and loads the cinema timezone early. */
function DocumentTitle() {
  usePublicSettings();
  const name = useCinemaName();
  const { t } = useTranslation();
  useEffect(() => {
    document.title = name || t('brand');
  }, [name, t]);
  return null;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <ToastProvider>
          <AuthProvider>
            <ThemeProvider>
              <DocumentTitle />
              <App />
            </ThemeProvider>
          </AuthProvider>
        </ToastProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
