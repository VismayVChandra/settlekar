import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, RouterProvider, type RouteObject } from 'react-router';
import { HomeRedirect, RequireAuth } from '@/app/app-shell';
import { AuthProvider } from '@/features/auth/auth-provider';
import { LoginPage, RegisterPage, ResetPasswordPage, UpdatePasswordPage } from '@/features/auth/auth-pages';
import { UiGallery } from '@/features/dev/ui-gallery';
import { ComingSoon, GoalsHome, MoneyHome, NotFound, NotificationsPage, SpacesHome } from '@/features/pages';
import { SettingsPage } from '@/features/settings/settings-page';
import { ThemeProvider } from '@/lib/theme';
import './styles.css';

const queryClient = new QueryClient({
  defaultOptions: {
    // Realtime is a hint; refetching on focus/reconnect is what keeps balances honest.
    queries: { staleTime: 30_000, refetchOnWindowFocus: true, refetchOnReconnect: true, retry: 1 },
  },
});

const soon = (title: string, phase: string): RouteObject['element'] => <ComingSoon title={title} phase={phase} />;

// Every route from the architecture proposal (section 12.3) resolves today; later phases fill them in.
const router = createBrowserRouter([
  { path: '/auth/login', element: <LoginPage /> },
  { path: '/auth/register', element: <RegisterPage /> },
  { path: '/auth/reset', element: <ResetPasswordPage /> },
  { path: '/auth/update-password', element: <UpdatePasswordPage /> },
  {
    element: <RequireAuth />,
    children: [
      { index: true, element: <HomeRedirect /> },
      { path: 'join', element: soon('Join a space', 'Phase 3') },
      { path: 'join/:token', element: soon('Join a space', 'Phase 3') },

      { path: 'money', element: <MoneyHome /> },
      { path: 'money/transactions', element: soon('Transactions', 'Phase 4') },
      { path: 'money/add', element: soon('Add to My Money', 'Phase 4') },
      { path: 'money/analytics', element: soon('Analytics', 'Phase 5') },

      { path: 'spaces', element: <SpacesHome /> },
      { path: 'spaces/new', element: soon('New space', 'Phase 3') },
      { path: 'spaces/:id', element: soon('Space', 'Phase 3') },
      { path: 'spaces/:id/*', element: soon('Space', 'Phase 3') },

      { path: 'goals', element: <GoalsHome /> },
      { path: 'goals/*', element: soon('Goals', 'Phase 4') },

      { path: 'notifications', element: <NotificationsPage /> },
      { path: 'settings', element: <SettingsPage /> },
      ...(import.meta.env.DEV ? [{ path: 'dev/ui', element: <UiGallery /> }] : []),
    ],
  },
  { path: '*', element: <NotFound /> },
]);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <RouterProvider router={router} />
        </AuthProvider>
      </QueryClientProvider>
    </ThemeProvider>
  </StrictMode>,
);
