import type { Notification } from '@settlekar/api';
import { Bell } from 'lucide-react';
import { useEffect } from 'react';
import { Link } from 'react-router';
import { Card } from '@/components/ui/card';
import { EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { backend } from '@/lib/backend';
import { cn } from '@/lib/cn';
import { useRead, useWrite } from '@/lib/data';
import { formatWhen } from '@/lib/format';

function describe(n: Notification): { text: string; to: string | null } {
  const p = n.payload as Record<string, string | undefined>;
  const space = n.space_name ?? 'a space';
  const base = n.space_id ? `/spaces/${n.space_id}` : null;
  switch (n.type) {
    case 'expense_created': return { text: `New expense “${p.title}” in ${space}`, to: base && p.expense_id ? `${base}/expenses/${p.expense_id}` : base };
    case 'expense_updated': return { text: `“${p.title}” was edited in ${space}`, to: base && p.expense_id ? `${base}/expenses/${p.expense_id}` : base };
    case 'expense_voided': return { text: `“${p.title}” was deleted in ${space}${p.reason ? `: ${p.reason}` : ''}`, to: base && p.expense_id ? `${base}/expenses/${p.expense_id}` : base };
    case 'settlement_recorded': return { text: `A payment was recorded in ${space}. Please confirm it.`, to: base && `${base}/balances` };
    case 'settlement_confirmed': return { text: `Your payment in ${space} was confirmed`, to: base && `${base}/balances` };
    case 'settlement_disputed': return { text: `Your payment in ${space} was disputed`, to: base && `${base}/balances` };
    case 'settlement_cancelled': return { text: `A payment in ${space} was cancelled`, to: base && `${base}/balances` };
    case 'settlement_resolved': return { text: `A disputed payment in ${space} was resolved`, to: base && `${base}/balances` };
    case 'member_joined': return { text: `${p.name ?? 'Someone'} joined ${space}`, to: base && `${base}/members` };
    default: return { text: `Update in ${space}`, to: base };
  }
}

export function NotificationsPage() {
  const q = useRead('api_my_notifications', {});
  const markRead = useWrite(backend.writes.markNotificationsRead);
  const hasUnread = q.data?.some((n) => !n.read_at);

  // Opening the page marks everything read (after it has rendered with the unread dots).
  useEffect(() => {
    if (!hasUnread) return;
    const t = setTimeout(() => markRead.mutate([]), 1500);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasUnread]);

  return (
    <>
      <PageHeader title="Notifications" />
      {q.isPending ? (
        <Skeleton className="h-40 rounded-card" />
      ) : !q.data?.length ? (
        <Card><EmptyState icon={Bell} title="You’re all caught up" body="We’ll let you know when friends add expenses or confirm payments." /></Card>
      ) : (
        <Card>
          <ul className="divide-y divide-border">
            {q.data.map((n) => {
              const d = describe(n);
              const inner = (
                <div className="flex items-start gap-3 px-4 py-3">
                  <span className={cn('mt-1.5 size-2 shrink-0 rounded-full', n.read_at ? 'bg-transparent' : 'bg-accent')} aria-label={n.read_at ? undefined : 'Unread'} />
                  <span className="flex-1 text-sm">{d.text}</span>
                  <span className="shrink-0 text-xs text-ink-faint">{formatWhen(n.created_at)}</span>
                </div>
              );
              return <li key={n.id}>{d.to ? <Link to={d.to} className="block hover:bg-surface-2">{inner}</Link> : inner}</li>;
            })}
          </ul>
        </Card>
      )}
    </>
  );
}
