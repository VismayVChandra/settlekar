import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, RouterProvider, type RouteObject } from 'react-router';
import { HomeRedirect, RequireAuth } from '@/app/app-shell';
import { AuthProvider } from '@/features/auth/auth-provider';
import { LoginPage, RegisterPage, ResetPasswordPage, UpdatePasswordPage } from '@/features/auth/auth-pages';
import { UiGallery } from '@/features/dev/ui-gallery';
import { NotificationsPage } from '@/features/notifications-page';
import { GoalDetailPage, GoalsHome, NewGoalPage } from '@/features/goals/goals-pages';
import { ChallengesPage } from '@/features/goals/challenges-page';
import { SpendWithPurposePage } from '@/features/goals/spend-with-purpose';
import { WishlistPage } from '@/features/goals/wishlist-page';
import { AnalyticsPage } from '@/features/money/analytics-page';
import { AddMoneyPage, MoneyHome, TransactionsPage } from '@/features/money/money-pages';
import { ComingSoon, NotFound } from '@/features/pages';
import { BalancesTab } from '@/features/spaces/balances-tab';
import { ExpenseDetailPage } from '@/features/spaces/expense-detail';
import { ExpenseFormPage } from '@/features/spaces/expense-form';
import { FeedTab } from '@/features/spaces/feed-tab';
import { MembersTab } from '@/features/spaces/members-tab';
import { SpaceLayout } from '@/features/spaces/space-layout';
import { TripTab } from '@/features/spaces/trip-tab';
import { JoinPage, NewSpacePage, SpacesHome } from '@/features/spaces/spaces-pages';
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
      { path: 'join', element: <JoinPage /> },
      { path: 'join/:token', element: <JoinPage /> },

      { path: 'money', element: <MoneyHome /> },
      { path: 'money/transactions', element: <TransactionsPage /> },
      { path: 'money/add', element: <AddMoneyPage /> },
      { path: 'money/analytics', element: <AnalyticsPage /> },

      { path: 'spaces', element: <SpacesHome /> },
      { path: 'spaces/new', element: <NewSpacePage /> },
      {
        path: 'spaces/:id',
        element: <SpaceLayout />,
        children: [
          { index: true, element: <FeedTab /> },
          { path: 'trip', element: <TripTab /> },
          { path: 'balances', element: <BalancesTab /> },
          { path: 'settlements', element: <BalancesTab /> },
          { path: 'members', element: <MembersTab /> },
        ],
      },
      // Full-width screens inside a space (no tab bar), still with the space loaded.
      {
        path: 'spaces/:id',
        element: <SpaceLayout bare />,
        children: [
          { path: 'add', element: <ExpenseFormPage /> },
          { path: 'expenses/:eid', element: <ExpenseDetailPage /> },
          { path: 'expenses/:eid/edit', element: <ExpenseFormPage /> },
          { path: '*', element: soon('Space', 'a later phase') },
        ],
      },

      { path: 'goals', element: <GoalsHome /> },
      { path: 'goals/new', element: <NewGoalPage /> },
      { path: 'goals/wishlist', element: <WishlistPage /> },
      { path: 'goals/challenges', element: <ChallengesPage /> },
      { path: 'goals/spend-with-purpose', element: <SpendWithPurposePage /> },
      { path: 'goals/:gid', element: <GoalDetailPage /> },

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
