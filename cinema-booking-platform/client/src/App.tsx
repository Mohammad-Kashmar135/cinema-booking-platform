import { lazy, Suspense, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Route, Routes } from 'react-router-dom';
import { AdminLayout, Header, RequireAuth, RequireStaff, SiteLayout } from './components/Layout';
import { Spinner } from './components/ui';
import { AccountLayout, BookingDetailPage, MyBookingsPage, MyTicketsPage, NotificationsPage, ProfilePage, SecurityPage, WalletPage } from './pages/Account';
import { ForgotPasswordPage, LoginPage, RegisterPage } from './pages/Auth';
import { CheckoutPage, MockGatewayPage, PaymentReturnPage, ShowtimePage } from './pages/Booking';
import HomePage from './pages/Home';
import { MovieDetailPage, MoviesPage } from './pages/Movies';
import { AdminSupportPage, NewSupportTicketPage, SupportPage, SupportThread, SupportThreadPage } from './pages/Support';

// Staff and admin areas are split into separate chunks.
const ScannerPage = lazy(() => import('./pages/staff/Scanner'));
const BoxOfficePage = lazy(() => import('./pages/staff/BoxOffice'));
const staff = () => import('./pages/staff/Bookings');
const StaffHomePage = lazy(() => staff().then((m) => ({ default: m.StaffHomePage })));
const StaffBookingsPage = lazy(() => staff().then((m) => ({ default: m.StaffBookingsPage })));
const StaffBookingDetailPage = lazy(() => staff().then((m) => ({ default: m.StaffBookingDetailPage })));
const ops = () => import('./pages/admin/Operations');
const DashboardPage = lazy(() => ops().then((m) => ({ default: m.DashboardPage })));
const AdminBookingsPage = lazy(() => ops().then((m) => ({ default: m.AdminBookingsPage })));
const AdminBookingDetailPage = lazy(() => ops().then((m) => ({ default: m.AdminBookingDetailPage })));
const PaymentsPage = lazy(() => ops().then((m) => ({ default: m.PaymentsPage })));
const CustomersPage = lazy(() => ops().then((m) => ({ default: m.CustomersPage })));
const CustomerDetailPage = lazy(() => ops().then((m) => ({ default: m.CustomerDetailPage })));
const StaffAdminPage = lazy(() => ops().then((m) => ({ default: m.StaffPage })));
const cat = () => import('./pages/admin/Catalogue');
const MoviesAdmin = lazy(() => cat().then((m) => ({ default: m.MoviesAdmin })));
const MovieEditor = lazy(() => cat().then((m) => ({ default: m.MovieEditor })));
const ShowtimesAdmin = lazy(() => cat().then((m) => ({ default: m.ShowtimesAdmin })));
const HallsAdmin = lazy(() => cat().then((m) => ({ default: m.HallsAdmin })));
const simple = () => import('./pages/admin/Simple');
const GenresAdmin = lazy(() => simple().then((m) => ({ default: m.GenresAdmin })));
const DiscountsAdmin = lazy(() => simple().then((m) => ({ default: m.DiscountsAdmin })));
const PromoCodesAdmin = lazy(() => simple().then((m) => ({ default: m.PromoCodesAdmin })));
const BannersAdmin = lazy(() => simple().then((m) => ({ default: m.BannersAdmin })));
const PricingAdmin = lazy(() => simple().then((m) => ({ default: m.PricingAdmin })));
const MaintenanceAdmin = lazy(() => simple().then((m) => ({ default: m.MaintenanceAdmin })));
const platform = () => import('./pages/admin/Platform');
const ReportsPage = lazy(() => platform().then((m) => ({ default: m.ReportsPage })));
const AuditPage = lazy(() => platform().then((m) => ({ default: m.AuditPage })));
const SettingsPage = lazy(() => platform().then((m) => ({ default: m.SettingsPage })));
const BackupsPage = lazy(() => platform().then((m) => ({ default: m.BackupsPage })));
const NotificationsAdminPage = lazy(() => platform().then((m) => ({ default: m.NotificationsAdminPage })));
const AdminSupportThread = () => <SupportThread admin />;

function NotFound() {
  const { t } = useTranslation();
  return (
    <main className="container">
      <div className="empty">
        <h1>{t('notFound.title')}</h1>
        <p>{t('notFound.body')}</p>
        <Link to="/" className="btn primary">
          {t('nav.home')}
        </Link>
      </div>
    </main>
  );
}

const auth = (el: ReactNode) => <RequireAuth>{el}</RequireAuth>;
const perm = (permission: string | undefined, el: ReactNode, superAdmin = false) => (
  <RequireStaff permission={permission} superAdmin={superAdmin}>
    {el}
  </RequireStaff>
);

export default function App() {
  return (
    <Suspense fallback={<Spinner />}>
      <Routes>
        <Route element={<SiteLayout />}>
          <Route index element={<HomePage />} />
          <Route path="movies" element={<MoviesPage />} />
          <Route path="movies/:id" element={<MovieDetailPage />} />
          <Route path="showtimes/:id" element={<ShowtimePage />} />
          <Route path="checkout/mock/:paymentId" element={auth(<MockGatewayPage />)} />
          <Route path="checkout/return/:paymentId" element={auth(<PaymentReturnPage />)} />
          <Route path="checkout/:bookingId" element={auth(<CheckoutPage />)} />
          <Route path="login" element={<LoginPage />} />
          <Route path="register" element={<RegisterPage />} />
          <Route path="forgot-password" element={<ForgotPasswordPage />} />
          <Route path="account" element={auth(<AccountLayout />)}>
            <Route index element={<ProfilePage />} />
            <Route path="bookings" element={<MyBookingsPage />} />
            <Route path="bookings/:id" element={<BookingDetailPage />} />
            <Route path="tickets" element={<MyTicketsPage />} />
            <Route path="wallet" element={<WalletPage />} />
            <Route path="notifications" element={<NotificationsPage />} />
            <Route path="security" element={<SecurityPage />} />
          </Route>
          <Route path="support" element={<SupportPage />} />
          <Route path="support/new" element={auth(<NewSupportTicketPage />)} />
          <Route path="support/:id" element={auth(<SupportThreadPage />)} />
          <Route path="staff" element={perm(undefined, <StaffHomePage />)} />
          <Route path="staff/scanner" element={perm('tickets.scan', <ScannerPage />)} />
          <Route path="staff/box-office" element={perm('box_office.sell', <BoxOfficePage />)} />
          <Route path="staff/bookings" element={perm('bookings.view', <StaffBookingsPage />)} />
          <Route path="staff/bookings/:id" element={perm('bookings.view', <StaffBookingDetailPage />)} />
          <Route path="*" element={<NotFound />} />
        </Route>
        <Route
          path="admin"
          element={
            <>
              <Header />
              <AdminLayout />
            </>
          }
        >
          <Route index element={<DashboardPage />} />
          <Route path="reports" element={perm('reports.view', <ReportsPage />)} />
          <Route path="movies" element={perm('movies.manage', <MoviesAdmin />)} />
          <Route path="movies/:id" element={perm('movies.manage', <MovieEditor />)} />
          <Route path="genres" element={perm('genres.manage', <GenresAdmin />)} />
          <Route path="banners" element={perm('banners.manage', <BannersAdmin />)} />
          <Route path="showtimes" element={perm('showtimes.manage', <ShowtimesAdmin />)} />
          <Route path="halls" element={perm('halls.manage', <HallsAdmin />)} />
          <Route path="pricing" element={perm('pricing.manage', <PricingAdmin />)} />
          <Route path="discounts" element={perm('discounts.manage', <DiscountsAdmin />)} />
          <Route path="promo-codes" element={perm('promo_codes.manage', <PromoCodesAdmin />)} />
          <Route path="bookings" element={perm('bookings.view', <AdminBookingsPage />)} />
          <Route path="bookings/:id" element={perm('bookings.view', <AdminBookingDetailPage />)} />
          <Route path="payments" element={perm('payments.view', <PaymentsPage />)} />
          <Route path="customers" element={perm('customers.view', <CustomersPage />)} />
          <Route path="customers/:id" element={perm('customers.view', <CustomerDetailPage />)} />
          <Route path="support" element={perm('support.manage', <AdminSupportPage />)} />
          <Route path="support/:id" element={perm('support.manage', <AdminSupportThread />)} />
          <Route path="staff" element={perm(undefined, <StaffAdminPage />, true)} />
          <Route path="notifications" element={perm(undefined, <NotificationsAdminPage />, true)} />
          <Route path="settings" element={perm(undefined, <SettingsPage />, true)} />
          <Route path="maintenance" element={perm(undefined, <MaintenanceAdmin />, true)} />
          <Route path="backups" element={perm('backups.manage', <BackupsPage />)} />
          <Route path="audit" element={perm('audit.view', <AuditPage />)} />
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
    </Suspense>
  );
}
