import { Bell, Plus, Settings, Target, Users, Wallet, type LucideIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, NavLink, Navigate, Outlet, useLocation } from 'react-router';
import { Avatar } from '@/components/ui/misc';
import { useAuth } from '@/features/auth/auth-provider';
import { backend } from '@/lib/backend';
import { useLiveRefetch, useRead } from '@/lib/data';
import { cn } from '@/lib/cn';
import { QuickAddSheet } from './quick-add';

export const MODULES: { to: string; label: string; icon: LucideIcon }[] = [
  { to: '/money', label: 'My Money', icon: Wallet },
  { to: '/spaces', label: 'Spaces', icon: Users },
  { to: '/goals', label: 'Goals', icon: Target },
];

const LAST_MODULE_KEY = 'sk-last-module';

/** Guard: signed-out users go to login and come back where they were heading. */
export function RequireAuth() {
  const auth = useAuth();
  const location = useLocation();
  if (auth.status === 'loading') return <FullPageSpinner />;
  if (auth.status === 'signed-out') return <Navigate to="/auth/login" replace state={{ from: location.pathname }} />;
  return <AppShell />;
}

/** `/` opens whichever module was used last. */
export function HomeRedirect() {
  const last = localStorage.getItem(LAST_MODULE_KEY);
  return <Navigate to={MODULES.some((m) => m.to === last) ? last! : '/money'} replace />;
}

function FullPageSpinner() {
  return (
    <div className="flex min-h-dvh items-center justify-center" role="status" aria-label="Loading">
      <img src="/icon.svg" alt="" className="size-12 animate-pulse" />
    </div>
  );
}

function AppShell() {
  const auth = useAuth();
  const location = useLocation();
  const [quickAdd, setQuickAdd] = useState(false);
  useLiveRefetch();
  const me = useRead('api_me', {});
  const name = me.data?.display_name ?? (auth.status === 'signed-in' ? auth.displayName : '');
  const unread = me.data?.unread_notifications ?? 0;

  useEffect(() => {
    const m = MODULES.find((x) => location.pathname.startsWith(x.to));
    if (m) localStorage.setItem(LAST_MODULE_KEY, m.to);
  }, [location.pathname]);

  return (
    <div className="min-h-dvh md:flex">
      {/* Desktop sidebar */}
      <aside className="sticky top-0 hidden h-dvh w-64 shrink-0 flex-col border-r border-border bg-surface px-3 py-5 md:flex">
        <Link to="/" className="mb-6 flex items-center gap-2.5 px-3">
          <img src="/icon.svg" alt="" className="size-8" />
          <span className="text-lg font-extrabold tracking-tight">SettleKar</span>
        </Link>
        <button
          onClick={() => setQuickAdd(true)}
          className="mb-4 flex h-11 items-center justify-center gap-2 rounded-control bg-accent font-semibold text-accent-ink shadow-card transition-colors hover:bg-accent-hover"
        >
          <Plus className="size-5" aria-hidden /> Add
        </button>
        <nav aria-label="Main" className="space-y-1">
          {MODULES.map((m) => <SideLink key={m.to} {...m} />)}
        </nav>
        <div className="mt-auto space-y-1 border-t border-border pt-3">
          <SideLink to="/notifications" label="Notifications" icon={Bell} badge={unread} />
          <SideLink to="/settings" label="Settings" icon={Settings} />
          <div className="mt-2 flex items-center gap-3 px-3 py-2">
            <Avatar name={name} size="sm" />
            <span className="truncate text-sm font-medium">{name}</span>
          </div>
        </div>
      </aside>

      <div className="min-w-0 flex-1">
        {/* Mobile top bar */}
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between border-b border-border bg-bg/85 px-4 backdrop-blur md:hidden">
          <Link to="/" className="flex items-center gap-2">
            <img src="/icon.svg" alt="" className="size-7" />
            <span className="font-extrabold tracking-tight">SettleKar</span>
          </Link>
          <div className="flex items-center gap-1">
            <Link to="/notifications" aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'} className="relative rounded-full p-2.5 text-ink-muted hover:bg-surface-2 hover:text-ink">
              <Bell className="size-5" />
              {unread > 0 && <span className="absolute right-2 top-2 size-2 rounded-full bg-accent ring-2 ring-bg" aria-hidden />}
            </Link>
            <Link to="/settings" aria-label="Settings and profile" className="p-1">
              <Avatar name={name} size="sm" />
            </Link>
          </div>
        </header>

        {backend.kind === 'local' && <LocalBanner />}

        <main className="mx-auto w-full max-w-3xl px-4 pb-28 pt-5 md:px-8 md:pb-12 md:pt-8">
          <Outlet />
        </main>
      </div>

      {/* Mobile bottom bar: three modules with the + in the middle */}
      <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-surface/95 pb-safe backdrop-blur md:hidden">
        <div className="mx-auto grid h-16 max-w-md grid-cols-5 items-center">
          <TabLink {...MODULES[0]!} />
          <TabLink {...MODULES[1]!} />
          <div className="flex justify-center">
            <button
              onClick={() => setQuickAdd(true)}
              aria-label="Add expense, income or contribution"
              className="-mt-6 flex size-14 items-center justify-center rounded-full bg-accent text-accent-ink shadow-pop ring-4 ring-bg transition-transform active:scale-95"
            >
              <Plus className="size-7" aria-hidden />
            </button>
          </div>
          <TabLink {...MODULES[2]!} />
          <TabLink to="/settings" label="Profile" icon={Settings} />
        </div>
      </nav>

      <QuickAddSheet open={quickAdd} onOpenChange={setQuickAdd} />
    </div>
  );
}

function SideLink({ to, label, icon: Icon, badge = 0 }: { to: string; label: string; icon: LucideIcon; badge?: number }) {
  return (
    <NavLink
      to={to}
      className={({ isActive }) =>
        cn(
          'flex h-11 items-center gap-3 rounded-control px-3 text-[15px] font-medium transition-colors',
          isActive ? 'bg-accent-soft text-accent' : 'text-ink-muted hover:bg-surface-2 hover:text-ink',
        )
      }
    >
      <Icon className="size-5" aria-hidden />
      {label}
      {badge > 0 && <span className="ml-auto rounded-full bg-accent px-1.5 text-xs font-bold text-accent-ink tabular">{badge > 99 ? '99+' : badge}</span>}
    </NavLink>
  );
}

function TabLink({ to, label, icon: Icon }: { to: string; label: string; icon: LucideIcon }) {
  return (
    <NavLink
      to={to}
      className={({ isActive }) =>
        cn('flex h-full flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition-colors', isActive ? 'text-accent' : 'text-ink-faint')
      }
    >
      <Icon className="size-[22px]" aria-hidden />
      {label}
    </NavLink>
  );
}

function LocalBanner() {
  return (
    <div className="border-b border-owe/20 bg-owe-soft px-4 py-1.5 text-center text-[12px] text-owe">
      <strong className="font-semibold">Local mode:</strong> data lives only in this browser. Switch accounts in Settings to act as a friend.
    </div>
  );
}
