import type { ExpenseCard, FeedItem, SettlementCard } from '@settlekar/api';
import { ArrowRight, Flag, HandCoins, MessageCircle, Receipt } from 'lucide-react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Avatar, Badge, EmptyState, Skeleton } from '@/components/ui/misc';
import { Balance, Money } from '@/components/ui/money';
import { cn } from '@/lib/cn';
import { useRead } from '@/lib/data';
import { CATEGORY_META, formatWhen } from '@/lib/format';
import { useSpace } from './space-context';

export function FeedTab() {
  const { detail, canWrite } = useSpace();
  const feed = useRead('api_space_feed', { p_space: detail.space.id });

  if (feed.isPending) return <div className="space-y-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-28 rounded-card" />)}</div>;
  if (!feed.data?.length) {
    return (
      <Card>
        <EmptyState
          icon={Receipt}
          title="No expenses yet"
          body="Add the first bill and SettleKar works out who owes whom."
          action={canWrite ? <Button asChild><Link to="add">Add expense</Link></Button> : undefined}
        />
      </Card>
    );
  }
  return (
    <ol className="space-y-3">
      {feed.data.map((item: FeedItem) => (
        <li key={`${item.kind}-${item.id}`}>{item.kind === 'expense' ? <ExpenseTicket e={item} /> : <SettlementRow s={item} />}</li>
      ))}
    </ol>
  );
}

/** "You owe ₹100" / "You’re owed ₹300" / "Not involved", from the viewer's lines on one expense. */
export function myNet(e: ExpenseCard, meId: string): bigint | null {
  const paid = e.payers.find((p) => p.member_id === meId)?.amount_minor ?? 0n;
  const share = e.participants.find((p) => p.member_id === meId)?.amount_minor ?? 0n;
  if (paid === 0n && share === 0n && !e.participants.some((p) => p.member_id === meId)) return null;
  const net = paid - share;
  return e.expense_kind === 'refund' ? -net : net;
}

function ExpenseTicket({ e }: { e: ExpenseCard }) {
  const { me, nameOf, memberById } = useSpace();
  const voided = e.status === 'voided';
  const net = myNet(e, me.id);
  const Icon = CATEGORY_META[e.category]?.icon ?? Receipt;
  const payers = e.payers.map((p) => nameOf(p.member_id));
  const paidBy = payers.length === 1 ? `${payers[0]} paid` : `${payers.length} people paid`;

  return (
    <Link to={`expenses/${e.id}`} className="block">
      <Card className={cn('overflow-hidden transition-colors hover:border-accent/40', voided && 'opacity-60')}>
        <div className="flex items-start gap-3 p-4">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-surface-2 text-ink-muted"><Icon className="size-5" aria-hidden /></span>
          <div className="min-w-0 flex-1">
            <p className={cn('truncate font-semibold', voided && 'line-through')}>
              {e.expense_kind === 'refund' && 'Refund: '}{e.title}
            </p>
            <p className="mt-0.5 text-sm text-ink-muted">{paidBy} · {formatWhen(e.occurred_at)}</p>
          </div>
          <Money minor={e.amount_minor} currency={e.currency} className={cn('text-lg font-bold', voided && 'line-through')} />
        </div>
        <div className="relative flex items-center" aria-hidden>
          <span className="-ml-2.5 size-5 rounded-full border border-border bg-bg" />
          <span className="mx-1 flex-1 border-t-2 border-dashed border-border" />
          <span className="-mr-2.5 size-5 rounded-full border border-border bg-bg" />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
          <div className="flex -space-x-2">
            {e.participants.slice(0, 5).map((p) => <Avatar key={p.member_id} name={memberById.get(p.member_id)?.display_name ?? '?'} size="sm" />)}
            {e.participants.length > 5 && <span className="flex size-7 items-center justify-center rounded-full bg-surface-2 text-[11px] font-semibold ring-2 ring-surface">+{e.participants.length - 5}</span>}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {voided && <Badge>Deleted</Badge>}
            {e.revision > 1 && !voided && <Badge>Edited</Badge>}
            {e.open_flag_count > 0 && <Badge tone="danger"><Flag className="size-3" aria-hidden /> Flagged</Badge>}
            {e.comment_count > 0 && <Badge><MessageCircle className="size-3" aria-hidden /> {e.comment_count}</Badge>}
            {!voided && net !== null && (net === 0n ? <span className="text-xs font-medium text-ink-muted">You’re even on this</span> : <Balance minor={net} currency={e.currency} size="sm" />)}
            {!voided && net === null && <span className="text-xs text-ink-faint">Not involved</span>}
          </div>
        </div>
      </Card>
    </Link>
  );
}

const STATUS_TONE = { pending: 'owe', confirmed: 'owed', disputed: 'danger', cancelled: 'neutral' } as const;
const STATUS_LABEL = { pending: 'Waiting to confirm', confirmed: 'Confirmed', disputed: 'Disputed', cancelled: 'Cancelled' };

function SettlementRow({ s }: { s: SettlementCard }) {
  const { nameOf } = useSpace();
  return (
    <Link to="balances" className="block">
      <Card className={cn('flex items-center gap-3 p-4 transition-colors hover:border-accent/40', s.status === 'cancelled' && 'opacity-60')}>
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-owed-soft text-owed"><HandCoins className="size-5" aria-hidden /></span>
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 truncate font-semibold">
            {nameOf(s.from_member)} <ArrowRight className="size-4 text-ink-faint" aria-label="paid" /> {nameOf(s.to_member)}
          </p>
          <p className="mt-0.5 text-sm text-ink-muted">Payment · {formatWhen(s.occurred_at)}</p>
        </div>
        <div className="flex flex-col items-end gap-1">
          <Money minor={s.amount_minor} currency={s.currency} className="font-bold" />
          <Badge tone={STATUS_TONE[s.status]}>{STATUS_LABEL[s.status]}</Badge>
        </div>
      </Card>
    </Link>
  );
}
