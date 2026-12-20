import { ArrowLeft, Plus, SearchX } from 'lucide-react';
import { useMemo } from 'react';
import { Link, NavLink, Outlet, useParams } from 'react-router';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Avatar, Badge, EmptyState, Skeleton } from '@/components/ui/misc';
import { Balance } from '@/components/ui/money';
import { cn } from '@/lib/cn';
import { useRead } from '@/lib/data';
import { SPACE_TYPE_META } from '@/lib/format';
import { buildSpaceCtx, SpaceContext } from './space-context';

/** `bare`: provide the space to child screens (add/edit/detail) without the header and tabs. */
export function SpaceLayout({ bare = false }: { bare?: boolean }) {
  const { id = '' } = useParams();
  const q = useRead('api_space', { p_space: id });
  const ctx = useMemo(() => (q.data ? buildSpaceCtx(q.data) : null), [q.data]);

  if (q.isPending) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-24 rounded-card" />
        <Skeleton className="h-40 rounded-card" />
      </div>
    );
  }
  if (!ctx) {
    return (
      <Card>
        <EmptyState
          icon={SearchX}
          title="Space not found"
          body="It may have been removed, or you’re not a member. Ask a friend for an invite."
          action={<Button asChild variant="secondary"><Link to="/spaces">All spaces</Link></Button>}
        />
      </Card>
    );
  }

  if (bare) return <SpaceContext.Provider value={ctx}><Outlet /></SpaceContext.Provider>;

  const { detail, me, canWrite } = ctx;
  const meta = SPACE_TYPE_META[detail.space.type];
  const active = detail.members.filter((m) => m.status === 'active');

  return (
    <SpaceContext.Provider value={ctx}>
      <Link to="/spaces" className="mb-3 inline-flex items-center gap-1 text-sm font-medium text-ink-muted hover:text-ink">
        <ArrowLeft className="size-4" aria-hidden /> Spaces
      </Link>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h1 className="truncate text-2xl font-extrabold tracking-tight">{detail.space.name}</h1>
            <Badge tone="accent"><meta.icon className="size-3" aria-hidden /> {meta.label}</Badge>
          </div>
          <div className="mt-2 flex items-center gap-3">
            <div className="flex -space-x-2">
              {active.slice(0, 6).map((m) => <Avatar key={m.id} name={m.display_name} size="sm" />)}
            </div>
            <span className="text-sm text-ink-muted">{active.length} {active.length === 1 ? 'person' : 'people'}</span>
          </div>
        </div>
        <div className="flex flex-col items-end gap-2">
          <Balance minor={me.balance_minor} currency={detail.space.currency} />
          {me.status !== 'active' && <Badge>You left this space · read only</Badge>}
        </div>
      </div>

      {/* Tabs scroll sideways on narrow phones instead of widening the page. */}
      <nav aria-label="Space sections" className="sticky top-14 z-10 -mx-4 mb-5 flex items-center gap-1 border-b border-border bg-bg/90 px-4 backdrop-blur md:top-0">
        <div className="-mb-px flex min-w-0 flex-1 gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {[
          { to: '', label: 'Activity', end: true },
          ...(detail.space.type === 'trip' ? [{ to: 'trip', label: 'Trip' }] : []),
          { to: 'balances', label: 'Balances' },
          { to: 'members', label: 'Members' },
        ].map((t) => (
          <NavLink
            key={t.label}
            to={t.to}
            end={t.end ?? false}
            className={({ isActive }) =>
              cn('shrink-0 whitespace-nowrap border-b-2 px-3 py-3 text-sm font-semibold transition-colors', isActive ? 'border-accent text-accent' : 'border-transparent text-ink-muted hover:text-ink')
            }
          >
            {t.label}
          </NavLink>
        ))}
        </div>
        {canWrite && (
          <Button asChild size="sm" className="my-1.5 shrink-0 px-2.5 sm:px-3">
            <Link to="add" aria-label="Add expense"><Plus className="size-4" aria-hidden /> <span className="hidden sm:inline">Add expense</span></Link>
          </Button>
        )}
      </nav>
      <Outlet />
    </SpaceContext.Provider>
  );
}
