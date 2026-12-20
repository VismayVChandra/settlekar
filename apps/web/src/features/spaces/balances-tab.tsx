import type { Member, Settlement } from '@settlekar/api';
import { formatMinor, parseAmount, suggestSettlements, type Payment } from '@settlekar/money';
import { ArrowRight, Check, CircleCheckBig, Smartphone, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/field';
import { Avatar, Badge, EmptyState } from '@/components/ui/misc';
import { Balance, Money } from '@/components/ui/money';
import { Sheet } from '@/components/ui/sheet';
import { FormError } from '@/features/auth/auth-pages';
import { cn } from '@/lib/cn';
import { errorMessage, useCommand, useRead } from '@/lib/data';
import { formatWhen, minorToInput, upiLink } from '@/lib/format';
import { useSpace, type SpaceCtx } from './space-context';

export function BalancesTab() {
  const ctx = useSpace();
  const { detail, me, nameOf, canWrite } = ctx;
  const settlements = useRead('api_space_settlements', { p_space: detail.space.id });
  const [record, setRecord] = useState<Partial<Payment> | null>(null);

  const suggestions = useMemo(() => {
    const bal = new Map(detail.members.map((m) => [m.id, m.balance_minor]));
    try {
      return suggestSettlements(bal);
    } catch {
      return []; // only if the integrity check fails, which the DB already guards against
    }
  }, [detail.members]);

  const open = (settlements.data ?? []).filter((s) => s.status === 'pending' || s.status === 'disputed');
  const done = (settlements.data ?? []).filter((s) => s.status === 'confirmed' || s.status === 'cancelled');
  const withBalance = detail.members.filter((m) => m.status === 'active' || m.balance_minor !== 0n);

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader title="Balances" />
        <ul className="divide-y divide-border">
          {withBalance.map((m) => (
            <li key={m.id} className="flex items-center gap-3 px-4 py-3">
              <Avatar name={m.display_name} />
              <span className="flex-1 truncate font-medium">{nameOf(m.id)}</span>
              <MemberBalance m={m} isMe={m.id === me.id} currency={detail.space.currency} />
            </li>
          ))}
        </ul>
      </Card>

      <Card>
        <CardHeader title="Suggested payments" />
        {suggestions.length === 0 ? (
          <EmptyState icon={CircleCheckBig} title="Everyone is settled up" body="Nobody owes anybody anything here right now." className="py-6" />
        ) : (
          <>
            <p className="px-4 pt-2 text-sm text-ink-muted">The fewest payments that settle everyone. Anyone can still pay anyone.</p>
            <ul className="divide-y divide-border">
              {suggestions.map((p) => <SuggestionRow key={`${p.from}-${p.to}`} p={p} ctx={ctx} onRecord={() => setRecord(p)} />)}
            </ul>
          </>
        )}
        {canWrite && (
          <div className="border-t border-border p-4">
            <Button variant="secondary" block onClick={() => setRecord({ from: me.id })}>Record a different payment</Button>
          </div>
        )}
      </Card>

      {open.length > 0 && (
        <Card>
          <CardHeader title="Waiting for confirmation" />
          <ul className="divide-y divide-border">{open.map((s) => <SettlementItem key={s.id} s={s} />)}</ul>
        </Card>
      )}

      {done.length > 0 && (
        <Card>
          <CardHeader title="Payment history" />
          <ul className="divide-y divide-border">{done.map((s) => <SettlementItem key={s.id} s={s} />)}</ul>
        </Card>
      )}

      <RecordSheet initial={record} onClose={() => setRecord(null)} />
    </div>
  );
}

function MemberBalance({ m, isMe, currency }: { m: Member; isMe: boolean; currency: string }) {
  if (m.balance_minor === 0n) return <span className="text-sm text-ink-muted">Settled</span>;
  const owed = m.balance_minor > 0n;
  const amount = formatMinor(owed ? m.balance_minor : -m.balance_minor, currency);
  if (isMe) return <Balance minor={m.balance_minor} currency={currency} size="sm" />;
  return (
    <span className={cn('text-sm', owed ? 'text-owed' : 'text-owe')}>
      {owed ? 'is owed ' : 'owes '}<span className="font-bold tabular">{amount}</span>
    </span>
  );
}

function SuggestionRow({ p, ctx, onRecord }: { p: Payment; ctx: SpaceCtx; onRecord: () => void }) {
  const { me, nameOf, memberById, canWrite, detail } = ctx;
  const receiver = memberById.get(p.to);
  const iPay = p.from === me.id;
  const involved = iPay || p.to === me.id;
  return (
    <li className="flex flex-wrap items-center gap-3 px-4 py-3">
      <span className="flex min-w-0 flex-1 items-center gap-2 text-sm">
        <span className="font-semibold">{nameOf(p.from)}</span>
        <ArrowRight className="size-4 shrink-0 text-ink-faint" aria-label="pays" />
        <span className="font-semibold">{nameOf(p.to)}</span>
      </span>
      <Money minor={p.amount} currency={detail.space.currency} className="font-bold" />
      {canWrite && involved && (
        <div className="flex w-full gap-2 sm:w-auto">
          {iPay && receiver?.upi_vpa && (
            <Button asChild size="sm" variant="soft">
              <a href={upiLink({ vpa: receiver.upi_vpa, name: receiver.display_name, amount: p.amount, note: `SettleKar: ${detail.space.name}` })}>
                <Smartphone className="size-4" aria-hidden /> Pay via UPI
              </a>
            </Button>
          )}
          <Button size="sm" variant={iPay ? 'primary' : 'secondary'} onClick={onRecord}>{iPay ? 'I paid this' : 'I received this'}</Button>
        </div>
      )}
    </li>
  );
}

const TONE = { pending: 'owe', confirmed: 'owed', disputed: 'danger', cancelled: 'neutral' } as const;
const LABEL = { pending: 'Waiting', confirmed: 'Confirmed', disputed: 'Disputed', cancelled: 'Cancelled' };

/** Mirrors private.can_respond_settlement: the counterparty, or anyone vouching for a placeholder. */
function canRespond(s: Settlement, ctx: SpaceCtx): boolean {
  const { me, memberById } = ctx;
  if (me.id === s.initiated_by || me.status !== 'active') return false;
  const counterparty = s.initiated_by === s.from_member ? s.to_member : s.from_member;
  if (me.id === counterparty) return true;
  return memberById.get(counterparty)?.is_placeholder === true;
}

function SettlementItem({ s }: { s: Settlement }) {
  const ctx = useSpace();
  const { me, nameOf, isAdmin, canWrite } = ctx;
  const respond = useCommand('respondSettlement');
  const cancel = useCommand('cancelSettlement');
  const resolve = useCommand('resolveSettlement');
  const err = respond.error ?? cancel.error ?? resolve.error;
  const counterparty = s.initiated_by === s.from_member ? s.to_member : s.from_member;

  return (
    <li className="px-4 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex min-w-0 flex-1 items-center gap-2 text-sm">
          <span className="font-semibold">{nameOf(s.from_member)}</span>
          <ArrowRight className="size-4 shrink-0 text-ink-faint" aria-label="paid" />
          <span className="font-semibold">{nameOf(s.to_member)}</span>
        </span>
        <Money minor={s.amount_minor} currency={s.currency} className="font-bold" />
        <Badge tone={TONE[s.status]}>{LABEL[s.status]}</Badge>
      </div>
      <p className="mt-1 text-xs text-ink-muted">
        Recorded by {nameOf(s.initiated_by)} · {formatWhen(s.occurred_at)}{s.method ? ` · ${s.method.toUpperCase()}` : ''}{s.note ? ` · “${s.note}”` : ''}
      </p>
      {s.status === 'pending' && !canRespond(s, ctx) && s.initiated_by !== me.id && (
        <p className="mt-1 text-xs text-ink-faint">Waiting for {nameOf(counterparty)} to confirm.</p>
      )}
      {canWrite && (
        <div className="mt-2 flex flex-wrap gap-2">
          {s.status === 'pending' && canRespond(s, ctx) && (
            <>
              <Button size="sm" loading={respond.isPending} onClick={() => respond.mutate({ settlementId: s.id, response: 'confirm' })}>
                <Check className="size-4" aria-hidden /> Confirm{ctx.memberById.get(counterparty)?.is_placeholder && me.id !== counterparty ? ` for ${nameOf(counterparty)}` : ''}
              </Button>
              <Button size="sm" variant="ghost" loading={respond.isPending}
                onClick={() => { const note = prompt('What’s wrong with this payment?') ?? undefined; respond.mutate({ settlementId: s.id, response: 'dispute', ...(note ? { note } : {}) }); }}>
                Dispute
              </Button>
            </>
          )}
          {(s.status === 'pending' || s.status === 'disputed') && s.initiated_by === me.id && (
            <Button size="sm" variant="ghost" loading={cancel.isPending} onClick={() => cancel.mutate({ settlementId: s.id })}><X className="size-4" aria-hidden /> Cancel</Button>
          )}
          {s.status === 'disputed' && isAdmin && s.initiated_by !== me.id && (
            <Button size="sm" variant="secondary" loading={resolve.isPending}
              onClick={() => { const note = prompt('How was this resolved?'); if (note) resolve.mutate({ settlementId: s.id, outcome: 'confirmed', note }); }}>
              Resolve as paid
            </Button>
          )}
        </div>
      )}
      {err && <p className="mt-2 text-sm text-danger">{errorMessage(err)}</p>}
    </li>
  );
}

function RecordSheet({ initial, onClose }: { initial: Partial<Payment> | null; onClose: () => void }) {
  const { detail, me, nameOf } = useSpace();
  const record = useCommand('recordSettlement');
  const active = detail.members.filter((m) => m.status === 'active');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<'upi' | 'cash' | 'other'>('upi');
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [key, setKey] = useState<Partial<Payment> | null>(null);

  if (initial !== key) {
    // Re-seed the form whenever the sheet opens with a new suggestion.
    setKey(initial);
    setFrom(initial?.from ?? me.id);
    setTo(initial?.to ?? '');
    setAmount(initial?.amount ? minorToInput(initial.amount) : '');
    setRequestId(crypto.randomUUID());
    record.reset();
  }
  const parsed = parseAmount(amount);
  const mine = from === me.id || to === me.id;
  const valid = parsed.ok && parsed.value > 0n && from && to && from !== to && mine;

  return (
    <Sheet open={initial !== null} onOpenChange={(o) => !o && onClose()} title="Record a payment"
      description="The other person confirms it before balances change. SettleKar never moves money.">
      <form className="space-y-4" onSubmit={async (e) => {
        e.preventDefault();
        if (!valid || !parsed.ok) return;
        await record.mutateAsync({ spaceId: detail.space.id, clientRequestId: requestId, fromMemberId: from, toMemberId: to, amount: parsed.value.toString(), method });
        onClose();
      }}>
        <FormError message={record.error ? errorMessage(record.error) : null} />
        <div className="grid grid-cols-2 gap-3">
          <Field label="Who paid">{(p) => (
            <select {...p} value={from} onChange={(e) => setFrom(e.target.value)} className="h-12 w-full rounded-control border border-border bg-surface px-3">
              {active.map((m) => <option key={m.id} value={m.id}>{nameOf(m.id)}</option>)}
            </select>
          )}</Field>
          <Field label="Who received">{(p) => (
            <select {...p} value={to} onChange={(e) => setTo(e.target.value)} className="h-12 w-full rounded-control border border-border bg-surface px-3">
              <option value="">Choose…</option>
              {active.filter((m) => m.id !== from).map((m) => <option key={m.id} value={m.id}>{nameOf(m.id)}</option>)}
            </select>
          )}</Field>
        </div>
        {!mine && from && to && <p className="text-sm text-owe">You can only record payments you made or received.</p>}
        <Field label="Amount">{(p) => <Input {...p} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="₹0" className="tabular" />}</Field>
        <div role="radiogroup" aria-label="How" className="grid grid-cols-3 gap-1 rounded-control bg-surface-2 p-1">
          {(['upi', 'cash', 'other'] as const).map((m) => (
            <button key={m} type="button" role="radio" aria-checked={method === m} onClick={() => setMethod(m)}
              className={cn('h-9 rounded-[10px] text-sm font-semibold', method === m ? 'bg-surface shadow-card' : 'text-ink-muted')}>
              {m === 'upi' ? 'UPI' : m === 'cash' ? 'Cash' : 'Other'}
            </button>
          ))}
        </div>
        <Button type="submit" block size="lg" loading={record.isPending} disabled={!valid}>Record payment</Button>
      </form>
    </Sheet>
  );
}
