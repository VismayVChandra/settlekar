import type { IntentTag, MoneyActivityItem } from '@settlekar/api';
import { formatMinor, parseAmount } from '@settlekar/money';
import { ArrowDownToLine, Flag, Plus, Receipt, Scale, Wallet } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/field';
import { EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { Money } from '@/components/ui/money';
import { Sheet } from '@/components/ui/sheet';
import { FormError } from '@/features/auth/auth-pages';
import { backend } from '@/lib/backend';
import { cn } from '@/lib/cn';
import { errorMessage, useRead, useWrite } from '@/lib/data';
import { CATEGORY_META, toLocalInput } from '@/lib/format';
import { ActivityRow, INTENT_LABEL } from './activity-row';

/** This calendar month in the viewer's own time zone. */
function useThisMonth() {
  return useMemo(() => {
    const now = new Date();
    const from = new Date(now.getFullYear(), now.getMonth(), 1);
    const to = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    return { p_from: from.toISOString(), p_to: to.toISOString(), label: now.toLocaleDateString('en-IN', { month: 'long' }) };
  }, []);
}

export function MoneyHome() {
  const month = useThisMonth();
  const summary = useRead('api_money_summary', { p_from: month.p_from, p_to: month.p_to });
  const activity = useRead('api_money_activity', { p_limit: 8 });
  const [adjust, setAdjust] = useState(false);
  const s = summary.data;

  return (
    <>
      <PageHeader
        title="My Money"
        subtitle="What you have, what you’re owed, and where it went."
        action={
          <div className="hidden gap-2 sm:flex">
            <Button asChild variant="secondary" size="sm"><Link to="/money/add?type=income"><ArrowDownToLine className="size-4" aria-hidden /> Income</Link></Button>
            <Button asChild size="sm"><Link to="/money/add?type=expense"><Plus className="size-4" aria-hidden /> Expense</Link></Button>
          </div>
        }
      />

      {!s ? (
        <Skeleton className="h-40 rounded-card" />
      ) : (
        <Card className="overflow-hidden">
          <div className="bg-gradient-to-br from-accent to-[color-mix(in_oklab,var(--accent),black_25%)] p-5 text-accent-ink">
            <p className="text-sm font-medium opacity-85">Tracked balance</p>
            <Money minor={s.tracked_minor} className="mt-1 block text-4xl font-extrabold tracking-tight" />
            {s.saved_minor > 0n ? (
              <p className="mt-2 text-sm opacity-90">
                <Money minor={s.available_minor} className="font-semibold" /> available · <Money minor={s.saved_minor} /> set aside in goals
              </p>
            ) : (
              <p className="mt-2 text-sm opacity-85">Based only on what you record here.</p>
            )}
          </div>
          <CardBody className="flex flex-wrap items-center justify-between gap-3">
            {s.has_opening_balance ? (
              <p className="text-sm text-ink-muted">Doesn’t match your wallet? Correct it without rewriting history.</p>
            ) : (
              <p className="text-sm text-ink-muted">Start with how much you have right now.</p>
            )}
            {s.has_opening_balance ? (
              <Button variant="soft" size="sm" onClick={() => setAdjust(true)}><Scale className="size-4" aria-hidden /> Adjust to actual</Button>
            ) : (
              <Button asChild variant="soft" size="sm"><Link to="/money/add?type=opening_balance"><Flag className="size-4" aria-hidden /> Set opening balance</Link></Button>
            )}
          </CardBody>
        </Card>
      )}

      {s && (
        <>
          <div className="mt-4 grid grid-cols-2 gap-4">
            <Stat title={`Income in ${month.label}`} minor={s.income_minor} />
            <Stat title={`Spending in ${month.label}`} minor={s.spending_minor} hint="Your own spends + your share of group bills" />
          </div>
          <div className="mt-4 grid grid-cols-2 gap-4">
            <Link to="/spaces"><Stat title="You’re owed" minor={s.receivable_minor} tone="owed" hint="Across all your spaces" /></Link>
            <Link to="/spaces"><Stat title="You owe" minor={s.payable_minor} tone="owe" hint="Across all your spaces" /></Link>
          </div>
          {s.by_category.length > 0 && <CategoryBreakdown items={s.by_category} total={s.spending_minor} month={month.label} />}
        </>
      )}

      <Card className="mt-4">
        <CardHeader title="Recent activity" action={activity.data?.length ? <Link to="/money/transactions" className="text-sm font-semibold text-accent hover:underline">See all</Link> : undefined} />
        {activity.isPending ? (
          <div className="space-y-2 p-4">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-12" />)}</div>
        ) : !activity.data?.length ? (
          <EmptyState icon={Wallet} title="Nothing recorded yet" body="Your income, spending and shared bills will show up here." />
        ) : (
          <ul className="divide-y divide-border pb-1">{activity.data.map((i) => <li key={`${i.kind}-${i.id}`}><ActivityRow item={i} /></li>)}</ul>
        )}
      </Card>

      <div className="mt-4 grid grid-cols-2 gap-3 sm:hidden">
        <Button asChild variant="secondary"><Link to="/money/add?type=income"><ArrowDownToLine className="size-4" aria-hidden /> Income</Link></Button>
        <Button asChild><Link to="/money/add?type=expense"><Plus className="size-4" aria-hidden /> Expense</Link></Button>
      </div>

      {s && <AdjustSheet open={adjust} onOpenChange={setAdjust} tracked={s.tracked_minor} />}
    </>
  );
}

function Stat({ title, minor, tone, hint }: { title: string; minor: bigint; tone?: 'owed' | 'owe'; hint?: string }) {
  return (
    <Card className="h-full">
      <CardBody>
        <p className="text-sm font-medium text-ink-muted">{title}</p>
        <Money minor={minor} className={cn('mt-1 block text-2xl font-bold', tone === 'owed' && 'text-owed', tone === 'owe' && 'text-owe')} />
        {hint && <p className="mt-1 text-xs text-ink-faint">{hint}</p>}
      </CardBody>
    </Card>
  );
}

function CategoryBreakdown({ items, total, month }: { items: { key: string; amount_minor: bigint }[]; total: bigint; month: string }) {
  const max = items.reduce((a, i) => (i.amount_minor > a ? i.amount_minor : a), 1n);
  return (
    <Card className="mt-4">
      <CardHeader title={`Where it went in ${month}`} action={<Link to="/money/analytics" className="text-sm font-semibold text-accent hover:underline">Trends</Link>} />
      <ul className="space-y-3 p-4" aria-label="Spending by category">
        {items.map((i) => {
          const meta = CATEGORY_META[i.key];
          const pct = total > 0n ? Number((i.amount_minor * 1000n) / total) / 10 : 0;
          return (
            <li key={i.key}>
              <div className="mb-1 flex items-center justify-between gap-3 text-sm">
                <span className="flex items-center gap-2 font-medium">
                  {meta && <meta.icon className="size-4 text-ink-muted" aria-hidden />} {meta?.label ?? i.key[0]!.toUpperCase() + i.key.slice(1)}
                </span>
                <span className="tabular text-ink-muted"><Money minor={i.amount_minor} className="font-semibold text-ink" /> · {pct}%</span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-surface-2" aria-hidden>
                <div className="h-full rounded-full bg-chart-1" style={{ width: `${Number((i.amount_minor * 100n) / max)}%` }} />
              </div>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

// ---------------------------------------------------------------------------------------------

const INTENTS: IntentTag[] = ['necessary', 'planned', 'unplanned', 'impulse'];

/** /money/add?type=expense|income|opening_balance */
export function AddMoneyPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const initial = params.get('type');
  const opening = initial === 'opening_balance';
  const [type, setType] = useState<'expense' | 'income'>(initial === 'income' ? 'income' : 'expense');
  const categories = useRead('api_personal_categories', {});
  const add = useWrite(backend.writes.addPersonal);
  const [amount, setAmount] = useState('');
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [when, setWhen] = useState(() => toLocalInput(new Date()));
  const [note, setNote] = useState('');
  const [intent, setIntent] = useState<IntentTag | null>(null);
  const [requestId] = useState(() => crypto.randomUUID());
  const [tried, setTried] = useState(false);

  const parsed = parseAmount(amount);
  const value = parsed.ok && parsed.value > 0n ? parsed.value : null;
  const kindCats = (categories.data ?? []).filter((c) => c.kind === type);
  const chosen = categoryId && kindCats.some((c) => c.id === categoryId) ? categoryId : null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (value === null) return;
    await add.mutateAsync([{
      type: opening ? 'opening_balance' : type,
      amount: value,
      categoryId: opening ? null : chosen,
      occurredAt: new Date(when).toISOString(),
      note: note.trim() || null,
      intentTag: !opening && type === 'expense' ? intent : null,
      clientRequestId: requestId,
    }]);
    navigate('/money', { replace: true });
  };

  return (
    <>
      <PageHeader
        title={opening ? 'Opening balance' : type === 'income' ? 'Add income' : 'Add expense'}
        subtitle={opening ? 'How much money do you have right now, across cash, bank and UPI? Everything after this builds on it.'
          : type === 'expense' ? 'Something only you paid for. Split bills go in a space instead.' : 'Allowance, salary, a gift. Repayments from friends are tracked automatically, so don’t add them here.'}
      />
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Card>
          <CardBody className="space-y-4">
            {!opening && (
              <div role="radiogroup" aria-label="Type" className="grid grid-cols-2 gap-1 rounded-control bg-surface-2 p-1">
                {(['expense', 'income'] as const).map((t) => (
                  <button key={t} type="button" role="radio" aria-checked={type === t} onClick={() => setType(t)}
                    className={cn('h-10 rounded-[10px] text-sm font-semibold', type === t ? 'bg-surface shadow-card' : 'text-ink-muted')}>
                    {t === 'expense' ? 'Expense' : 'Income'}
                  </button>
                ))}
              </div>
            )}
            <Field label="Amount" error={tried && value === null ? 'Enter an amount, like 450 or 99.50' : undefined}>
              {(p) => (
                <div className="relative">
                  <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-2xl font-bold text-ink-muted">₹</span>
                  <Input {...p} inputMode="decimal" autoFocus placeholder="0" value={amount} onChange={(e) => setAmount(e.target.value)} className="h-16 pl-10 text-3xl font-extrabold tabular" />
                </div>
              )}
            </Field>
            {!opening && (
              <div>
                <p className="mb-2 text-sm font-medium">Category</p>
                <div className="flex flex-wrap gap-2">
                  {kindCats.map((c) => {
                    const meta = CATEGORY_META[c.name.toLowerCase()];
                    return (
                      <button key={c.id} type="button" aria-pressed={chosen === c.id} onClick={() => setCategoryId(chosen === c.id ? null : c.id)}
                        className={cn('flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-medium',
                          chosen === c.id ? 'border-accent bg-accent-soft text-accent' : 'border-border text-ink-muted hover:bg-surface-2')}>
                        {meta && <meta.icon className="size-4" aria-hidden />} {c.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
            <Field label={opening ? 'As of' : 'When'}>{(p) => <Input {...p} type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />}</Field>
            {!opening && (
              <Field label="Note (optional)">{(p) => <Input {...p} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} placeholder={type === 'expense' ? 'Notebook, haircut…' : 'November allowance'} />}</Field>
            )}
            {!opening && type === 'expense' && (
              <fieldset>
                <legend className="mb-1 text-sm font-medium">Was it… <span className="font-normal text-ink-faint">(optional, just for you)</span></legend>
                <div className="flex flex-wrap gap-2">
                  {INTENTS.map((t) => (
                    <button key={t} type="button" aria-pressed={intent === t} onClick={() => setIntent(intent === t ? null : t)}
                      className={cn('rounded-full border px-3 py-1.5 text-sm font-medium', intent === t ? 'border-accent bg-accent-soft text-accent' : 'border-border text-ink-muted hover:bg-surface-2')}>
                      {INTENT_LABEL[t]}
                    </button>
                  ))}
                </div>
              </fieldset>
            )}
          </CardBody>
        </Card>
        <FormError message={add.error ? errorMessage(add.error) : null} />
        <div className="flex gap-3">
          <Button type="button" variant="secondary" onClick={() => navigate(-1)}>Cancel</Button>
          <Button type="submit" block size="lg" loading={add.isPending}>Save</Button>
        </div>
      </form>
    </>
  );
}

// ---------------------------------------------------------------------------------------------

export function TransactionsPage() {
  const [pages, setPages] = useState<string[]>(['']);
  return (
    <>
      <PageHeader title="All activity" subtitle="Everything that moved your money, newest first." />
      <Card>
        <ul className="divide-y divide-border">
          {pages.map((before, i) => (
            <ActivityPage key={before || 'first'} before={before || null} last={i === pages.length - 1} onMore={(b) => setPages([...pages, b])} />
          ))}
        </ul>
      </Card>
    </>
  );
}

const PAGE = 30;

function ActivityPage({ before, last, onMore }: { before: string | null; last: boolean; onMore: (before: string) => void }) {
  const q = useRead('api_money_activity', { p_before: before, p_limit: PAGE });
  const del = useWrite(backend.writes.deletePersonal);
  if (q.isPending) return <li className="p-4"><Skeleton className="h-12" /></li>;
  const items: MoneyActivityItem[] = q.data ?? [];
  if (!items.length && !before) return <li><EmptyState icon={Receipt} title="Nothing yet" body="Add an expense or income to get started." /></li>;
  return (
    <>
      {items.map((i) => <li key={`${i.kind}-${i.id}`}><ActivityRow item={i} onDelete={(id) => del.mutate([id])} /></li>)}
      {del.error && <li className="px-4 py-2 text-sm text-danger">{errorMessage(del.error)}</li>}
      {last && items.length === PAGE && (
        <li className="p-3"><Button variant="ghost" block onClick={() => onMore(items[items.length - 1]!.occurred_at)}>Load more</Button></li>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------------------------

/** Writes a signed adjustment so the tracked balance matches reality, without editing history. */
function AdjustSheet({ open, onOpenChange, tracked }: { open: boolean; onOpenChange: (o: boolean) => void; tracked: bigint }) {
  const add = useWrite(backend.writes.addPersonal);
  const [actual, setActual] = useState('');
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const parsed = parseAmount(actual);
  const diff = parsed.ok ? parsed.value - tracked : null;

  return (
    <Sheet open={open} onOpenChange={(o) => { onOpenChange(o); if (!o) { setActual(''); setRequestId(crypto.randomUUID()); } }}
      title="Adjust to actual" description={`SettleKar thinks you have ${formatMinor(tracked)}. If you forgot a cash spend, enter what you really have.`}>
      <form className="space-y-4" onSubmit={async (e) => {
        e.preventDefault();
        if (diff === null || diff === 0n) return onOpenChange(false);
        await add.mutateAsync([{ type: 'adjustment', amount: diff, occurredAt: new Date().toISOString(), note: null, clientRequestId: requestId }]);
        onOpenChange(false);
      }}>
        <FormError message={add.error ? errorMessage(add.error) : null} />
        <Field label="What you actually have right now">{(p) => <Input {...p} inputMode="decimal" value={actual} onChange={(e) => setActual(e.target.value)} placeholder="₹0" className="tabular" autoFocus />}</Field>
        {diff !== null && (
          <p className="text-sm text-ink-muted">
            {diff === 0n ? 'That already matches.' : <>This records an adjustment of <strong className="tabular text-ink">{diff > 0n ? '+' : '−'}{formatMinor(diff < 0n ? -diff : diff)}</strong>. Your history stays as it is.</>}
          </p>
        )}
        <Button type="submit" block loading={add.isPending} disabled={diff === null}>Save adjustment</Button>
      </form>
    </Sheet>
  );
}
