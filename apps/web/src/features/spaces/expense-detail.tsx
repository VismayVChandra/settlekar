import type { ExpenseDetail } from '@settlekar/api';
import { ArrowLeft, Flag, History, Pencil, RotateCcw, Send, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/field';
import { Avatar, Badge, Skeleton } from '@/components/ui/misc';
import { Balance, Money } from '@/components/ui/money';
import { Sheet } from '@/components/ui/sheet';
import { FormError } from '@/features/auth/auth-pages';
import { backend } from '@/lib/backend';
import { cn } from '@/lib/cn';
import { errorMessage, useCommand, useRead, useWrite } from '@/lib/data';
import { CATEGORY_META, formatWhen } from '@/lib/format';
import { myNet } from './feed-tab';
import { useSpace } from './space-context';

const CHARGE_LABEL: Record<string, string> = { tax: 'Tax / GST', service: 'Service charge', tip: 'Tip', delivery: 'Delivery', discount: 'Discount', other: 'Other charge' };
const SPLIT_LABEL ={ equal: 'Split equally', exact: 'Exact amounts', percent: 'By percentage', shares: 'By shares', items: 'By items' };

export function ExpenseDetailPage() {
  const { eid = '' } = useParams();
  const q = useRead('api_expense', { p_expense: eid });
  if (q.isPending) return <Skeleton className="h-96 rounded-card" />;
  if (!q.data) return <FormError message="That expense doesn’t exist or you can’t see it." />;
  return <Detail e={q.data} />;
}

function Detail({ e }: { e: ExpenseDetail }) {
  const { me, nameOf, isAdmin, canWrite, detail } = useSpace();
  const [voidOpen, setVoidOpen] = useState(false);
  const [flagOpen, setFlagOpen] = useState(false);
  const restore = useCommand('restoreExpense');
  const voided = e.status === 'voided';
  const isPayer = e.payers.some((p) => p.member_id === me.id);
  const canEdit = canWrite && (isAdmin || e.created_by === me.user_id || isPayer);
  const net = myNet(e, me.id);
  const Icon = CATEGORY_META[e.category]?.icon;

  return (
    <div className="space-y-4">
      <Link to={`/spaces/${detail.space.id}`} className="inline-flex items-center gap-1 text-sm font-medium text-ink-muted hover:text-ink">
        <ArrowLeft className="size-4" aria-hidden /> Activity
      </Link>

      <Card>
        <CardBody>
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <p className="flex items-center gap-1.5 text-sm text-ink-muted">
                {Icon && <Icon className="size-4" aria-hidden />} {CATEGORY_META[e.category]?.label} · {formatWhen(e.occurred_at)}
              </p>
              <h1 className={cn('mt-1 text-2xl font-extrabold tracking-tight', voided && 'line-through')}>{e.expense_kind === 'refund' && 'Refund: '}{e.title}</h1>
            </div>
            <Money minor={e.amount_minor} currency={e.currency} className={cn('text-2xl font-extrabold', voided && 'line-through')} />
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {voided && <Badge tone="danger">Deleted: {e.void_reason}</Badge>}
            {e.revision > 1 && !voided && <Badge>Edited {e.revision - 1}×</Badge>}
            {e.flags.filter((f) => f.status === 'open').map((f) => <Badge key={f.id} tone="danger"><Flag className="size-3" aria-hidden /> {nameOf(f.raised_by)}: {f.reason}</Badge>)}
            {!voided && net !== null && net !== 0n && <Balance minor={net} currency={e.currency} size="sm" />}
          </div>
          {canWrite && (
            <div className="mt-4 flex flex-wrap gap-2">
              {canEdit && !voided && <Button asChild size="sm" variant="secondary"><Link to="edit"><Pencil className="size-4" aria-hidden /> Edit</Link></Button>}
              {canEdit && !voided && <Button size="sm" variant="ghost" onClick={() => setVoidOpen(true)}><Trash2 className="size-4" aria-hidden /> Delete</Button>}
              {voided && (isAdmin || e.created_by === me.user_id) && (
                <Button size="sm" variant="secondary" loading={restore.isPending} onClick={() => restore.mutate({ expenseId: e.id, expectedRevision: e.revision })}>
                  <RotateCcw className="size-4" aria-hidden /> Restore
                </Button>
              )}
              {!voided && <Button size="sm" variant="ghost" onClick={() => setFlagOpen(true)}><Flag className="size-4" aria-hidden /> Something’s wrong</Button>}
            </div>
          )}
          {restore.error && <p className="mt-2 text-sm text-danger">{errorMessage(restore.error)}</p>}
        </CardBody>
      </Card>

      <div className="grid gap-4 sm:grid-cols-2">
        <Card>
          <CardHeader title="Paid by" />
          <ul className="divide-y divide-border">
            {e.payers.map((p) => <LineRow key={p.member_id} memberId={p.member_id} amount={p.amount_minor} />)}
          </ul>
        </Card>
        <Card>
          <CardHeader title={SPLIT_LABEL[e.split_method]} />
          <ul className="divide-y divide-border">
            {e.participants.map((p) => (
              <LineRow key={p.member_id} memberId={p.member_id} amount={p.amount_minor}
                note={e.split_method === 'percent' ? `${Number(p.split_input) / 100}%` : e.split_method === 'shares' ? `${p.split_input} share${p.split_input === '1' ? '' : 's'}` : undefined} />
            ))}
          </ul>
        </Card>
      </div>

      {e.items.length > 0 && (
        <Card>
          <CardHeader title="Items" />
          <ul className="divide-y divide-border">
            {e.items.map((i) => (
              <li key={i.id} className="flex items-start justify-between gap-3 px-4 py-2.5 text-sm">
                <span>
                  <span className="font-medium">{i.name}</span>
                  <span className="block text-xs text-ink-muted">{i.assignees.map((a) => nameOf(a.member_id)).join(', ')}</span>
                </span>
                <Money minor={i.amount_minor} className="font-semibold" />
              </li>
            ))}
            {e.charges.map((c) => (
              <li key={c.id} className="flex items-center justify-between px-4 py-2 text-sm text-ink-muted">
                <span>{CHARGE_LABEL[c.kind] ?? c.kind} <span className="text-xs">· {c.allocation === 'equal' ? 'split equally' : 'by what each had'}</span></span>
                <span className="tabular">{c.amount_minor < 0n ? '−' : ''}<Money minor={c.amount_minor < 0n ? -c.amount_minor : c.amount_minor} /></span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Comments e={e} />

      {e.revisions.length > 0 && (
        <Card>
          <CardHeader title={<span className="flex items-center gap-2"><History className="size-4" aria-hidden /> History</span>} />
          <ol className="space-y-3 p-4 text-sm">
            {e.revisions.map((r) => (
              <li key={r.revision} className="flex gap-3">
                <span className="mt-1.5 size-2 shrink-0 rounded-full bg-border" aria-hidden />
                <span>
                  <span className="text-ink-muted">{formatWhen(r.changed_at)} · </span>
                  Version {r.revision} was “{r.title}” for <Money minor={r.amount_minor} currency={e.currency} className="font-semibold" />
                  {r.reason && <span className="text-ink-muted"> · {r.reason}</span>}
                </span>
              </li>
            ))}
          </ol>
        </Card>
      )}

      <VoidSheet e={e} open={voidOpen} onOpenChange={setVoidOpen} />
      <FlagSheet e={e} open={flagOpen} onOpenChange={setFlagOpen} />
    </div>
  );
}

function LineRow({ memberId, amount, note }: { memberId: string; amount: bigint; note?: string | undefined }) {
  const { nameOf, memberById } = useSpace();
  return (
    <li className="flex items-center gap-3 px-4 py-2.5">
      <Avatar name={memberById.get(memberId)?.display_name ?? '?'} size="sm" />
      <span className="flex-1 truncate text-sm font-medium">{nameOf(memberId)}</span>
      {note && <span className="text-xs text-ink-muted">{note}</span>}
      <Money minor={amount} className="text-sm font-semibold" />
    </li>
  );
}

function Comments({ e }: { e: ExpenseDetail }) {
  const { me, nameOf, memberById, canWrite } = useSpace();
  const [body, setBody] = useState('');
  const add = useWrite(backend.writes.addComment);
  return (
    <Card>
      <CardHeader title={`Comments${e.comments.length ? ` (${e.comments.length})` : ''}`} />
      <CardBody className="space-y-3">
        {e.comments.length === 0 && <p className="text-sm text-ink-muted">No comments yet.</p>}
        {e.comments.map((c) => (
          <div key={c.id} className="flex gap-3">
            <Avatar name={memberById.get(c.member_id)?.display_name ?? '?'} size="sm" />
            <div className="min-w-0 rounded-2xl rounded-tl-sm bg-surface-2 px-3 py-2">
              <p className="text-xs font-semibold">{nameOf(c.member_id)} <span className="font-normal text-ink-faint">· {formatWhen(c.created_at)}</span></p>
              <p className="mt-0.5 whitespace-pre-wrap break-words text-sm">{c.body}</p>
            </div>
          </div>
        ))}
        {canWrite && (
          <form
            className="flex gap-2 pt-1"
            onSubmit={async (ev) => {
              ev.preventDefault();
              if (!body.trim()) return;
              await add.mutateAsync([e.id, me.id, body.trim()]);
              setBody('');
            }}
          >
            <Input aria-label="Write a comment" placeholder="Write a comment…" value={body} maxLength={1000} onChange={(ev) => setBody(ev.target.value)} className="h-11" />
            <Button type="submit" size="icon" aria-label="Send comment" loading={add.isPending} disabled={!body.trim()}><Send className="size-4" /></Button>
          </form>
        )}
        {add.error && <p className="text-sm text-danger">{errorMessage(add.error)}</p>}
      </CardBody>
    </Card>
  );
}

function VoidSheet({ e, open, onOpenChange }: { e: ExpenseDetail; open: boolean; onOpenChange: (o: boolean) => void }) {
  const voidIt = useCommand('voidExpense');
  const [reason, setReason] = useState('');
  return (
    <Sheet open={open} onOpenChange={onOpenChange} title="Delete this expense?" description="It stops counting towards balances. It stays in the feed, crossed out, and can be restored.">
      <form className="space-y-4" onSubmit={async (ev) => {
        ev.preventDefault();
        await voidIt.mutateAsync({ expenseId: e.id, expectedRevision: e.revision, reason: reason.trim() });
        onOpenChange(false);
      }}>
        <FormError message={voidIt.error ? errorMessage(voidIt.error) : null} />
        <Field label="Why?" hint="Everyone on this expense will see the reason.">
          {(p) => <Input {...p} value={reason} onChange={(ev) => setReason(ev.target.value)} placeholder="Added twice" autoFocus />}
        </Field>
        <Button type="submit" variant="danger" block loading={voidIt.isPending} disabled={!reason.trim()}>Delete expense</Button>
      </form>
    </Sheet>
  );
}

function FlagSheet({ e, open, onOpenChange }: { e: ExpenseDetail; open: boolean; onOpenChange: (o: boolean) => void }) {
  const { me } = useSpace();
  const flag = useWrite(backend.writes.raiseFlag);
  const [reason, setReason] = useState('');
  return (
    <Sheet open={open} onOpenChange={onOpenChange} title="Something’s wrong?" description="This flags the expense for everyone. It doesn’t change any balances.">
      <form className="space-y-4" onSubmit={async (ev) => {
        ev.preventDefault();
        await flag.mutateAsync([e.id, me.id, reason.trim()]);
        setReason('');
        onOpenChange(false);
      }}>
        <FormError message={flag.error ? errorMessage(flag.error) : null} />
        <Field label="What’s wrong?">{(p) => <Input {...p} value={reason} onChange={(ev) => setReason(ev.target.value)} placeholder="I wasn’t at this dinner" autoFocus />}</Field>
        <Button type="submit" block loading={flag.isPending} disabled={!reason.trim()}>Flag expense</Button>
      </form>
    </Sheet>
  );
}
