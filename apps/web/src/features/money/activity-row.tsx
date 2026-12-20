import type { MoneyActivityItem } from '@settlekar/api';
import { formatMinor } from '@settlekar/money';
import { ArrowDownLeft, ArrowUpRight, Flag, PiggyBank, Scale, Trash2, Users, Wallet } from 'lucide-react';
import { Link } from 'react-router';
import { cn } from '@/lib/cn';
import { CATEGORY_META, formatWhen } from '@/lib/format';

/** One line of My Money activity. `onDelete` is offered for personal entries only. */
export function ActivityRow({ item, onDelete }: { item: MoneyActivityItem; onDelete?: (id: string) => void }) {
  const d = describe(item);
  const body = (
    <div className="flex items-center gap-3 px-4 py-3">
      <span className={cn('flex size-10 shrink-0 items-center justify-center rounded-xl', d.iconTone)}>
        <d.icon className="size-5" aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold">{d.title}</p>
        <p className="truncate text-xs text-ink-muted">{d.subtitle} · {formatWhen(item.occurred_at)}</p>
      </div>
      <div className="text-right">
        <p className={cn('text-sm font-bold tabular', d.amountTone)}>{d.amount}</p>
        {d.note && <p className="text-xs text-ink-faint tabular">{d.note}</p>}
      </div>
      {onDelete && item.kind === 'personal' && (
        <button
          type="button"
          aria-label={`Delete ${d.title}`}
          onClick={(e) => {
            e.preventDefault();
            if (confirm(`Delete “${d.title}”? It stops counting towards your balance.`)) onDelete(item.id);
          }}
          className="-mr-2 rounded-full p-2 text-ink-faint hover:bg-surface-2 hover:text-danger"
        >
          <Trash2 className="size-4" />
        </button>
      )}
    </div>
  );
  return d.to ? <Link to={d.to} className="block hover:bg-surface-2">{body}</Link> : body;
}

function describe(i: MoneyActivityItem) {
  const neutral = 'bg-surface-2 text-ink-muted';
  switch (i.kind) {
    case 'personal': {
      const meta = i.category ? CATEGORY_META[i.category] : undefined;
      if (i.type === 'income')
        return { icon: ArrowDownLeft, iconTone: 'bg-owed-soft text-owed', title: i.note || i.category_name || 'Income', subtitle: i.category_name ?? 'Income',
          amount: `+${formatMinor(i.amount_minor)}`, amountTone: 'text-owed', note: null, to: null };
      if (i.type === 'opening_balance')
        return { icon: Flag, iconTone: 'bg-accent-soft text-accent', title: 'Opening balance', subtitle: 'Starting point',
          amount: formatMinor(i.amount_minor), amountTone: '', note: null, to: null };
      if (i.type === 'adjustment')
        return { icon: Scale, iconTone: neutral, title: 'Adjusted to actual', subtitle: 'Correction',
          amount: `${i.amount_minor > 0n ? '+' : '−'}${formatMinor(i.amount_minor < 0n ? -i.amount_minor : i.amount_minor)}`, amountTone: '', note: null, to: null };
      return { icon: meta?.icon ?? Wallet, iconTone: neutral, title: i.note || i.category_name || 'Expense', subtitle: i.category_name ?? 'Personal',
        amount: `−${formatMinor(i.amount_minor)}`, amountTone: '', note: i.intent_tag ? INTENT_LABEL[i.intent_tag] : null, to: null };
    }
    case 'shared': {
      const meta = CATEGORY_META[i.category];
      const refund = i.expense_kind === 'refund';
      const base = { icon: meta?.icon ?? Users, iconTone: neutral, title: `${refund ? 'Refund: ' : ''}${i.title}`, subtitle: i.space_name, to: `/spaces/${i.space_id}/expenses/${i.id}` };
      // If I paid, the cash that left my wallet is the headline; otherwise no cash moved, so
      // show my share (what I now owe for it) rather than a confusing ₹0.
      return i.paid_minor > 0n
        ? { ...base, amount: `${refund ? '+' : '−'}${formatMinor(i.paid_minor)}`, amountTone: '', note: `your share ${formatMinor(i.share_minor)}` }
        : { ...base, amount: formatMinor(i.share_minor), amountTone: 'text-ink-muted', note: 'your share · someone else paid' };
    }
    case 'settlement':
      return i.direction === 'in'
        ? { icon: ArrowDownLeft, iconTone: 'bg-owed-soft text-owed', title: `${i.counterparty ?? 'Someone'} paid you back`, subtitle: i.space_name,
            amount: `+${formatMinor(i.amount_minor)}`, amountTone: 'text-owed', note: 'repayment, not income', to: `/spaces/${i.space_id}/balances` }
        : { icon: ArrowUpRight, iconTone: neutral, title: `You paid ${i.counterparty ?? 'someone'} back`, subtitle: i.space_name,
            amount: `−${formatMinor(i.amount_minor)}`, amountTone: '', note: 'repayment', to: `/spaces/${i.space_id}/balances` };
    case 'goal':
      return {
        icon: PiggyBank, iconTone: 'bg-accent-soft text-accent',
        title: i.amount_minor > 0n ? `Saved to ${i.goal_name}` : `Took from ${i.goal_name}`, subtitle: 'Goal',
        amount: formatMinor(i.amount_minor < 0n ? -i.amount_minor : i.amount_minor), amountTone: 'text-accent',
        note: 'stays in your balance', to: `/goals/${i.goal_id}`,
      };
  }
}

export const INTENT_LABEL = { necessary: 'Needed', planned: 'Planned', unplanned: 'Unplanned', impulse: 'Impulse' } as const;
