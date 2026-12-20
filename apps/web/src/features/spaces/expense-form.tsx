import type { CommandInput, ExpenseDetail, Member } from '@settlekar/api';
import { CATEGORIES } from '@settlekar/api';
import { buildExpense, formatMinor, parseAmount, parsePercent, type SplitSpec } from '@settlekar/money';
import { Minus, Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/field';
import { Avatar, PageHeader, Skeleton } from '@/components/ui/misc';
import { FormError } from '@/features/auth/auth-pages';
import { cn } from '@/lib/cn';
import { errorMessage, useCommand, useRead } from '@/lib/data';
import { CATEGORY_META, minorToInput, toLocalInput } from '@/lib/format';
import { emptyItems, ItemsEditor, itemsFromExpense, itemsToSpec, type ItemsState } from './items-editor';
import { useSpace } from './space-context';

type Method = 'equal' | 'exact' | 'percent' | 'shares' | 'items';
const METHODS: { value: Method; label: string; hint: string }[] = [
  { value: 'equal', label: 'Equally', hint: 'Everyone ticked pays the same' },
  { value: 'exact', label: 'Exact ₹', hint: 'Type each person’s amount' },
  { value: 'percent', label: '%', hint: 'Percentages that add to 100' },
  { value: 'shares', label: 'Shares', hint: 'e.g. 2 shares for someone who had double' },
  { value: 'items', label: 'Items', hint: 'Who had what, plus tax, service, tip or a discount' },
];

interface FormState {
  amount: string;
  title: string;
  category: (typeof CATEGORIES)[number];
  when: string;
  multiPayer: boolean;
  payer: string;
  payerAmounts: Record<string, string>;
  method: Method;
  included: Record<string, boolean>; // equal
  values: Record<string, string>; // exact ₹ / percent / shares, by member
  itemized: ItemsState; // items
}

/** Route: /spaces/:id/add and /spaces/:id/expenses/:eid/edit */
export function ExpenseFormPage() {
  const { eid } = useParams();
  if (!eid) return <ExpenseForm />;
  return <EditLoader expenseId={eid} />;
}

function EditLoader({ expenseId }: { expenseId: string }) {
  const q = useRead('api_expense', { p_expense: expenseId });
  if (q.isPending) return <Skeleton className="h-96 rounded-card" />;
  if (!q.data) return <FormError message="That expense doesn’t exist or you can’t see it." />;
  return <ExpenseForm existing={q.data} />;
}

function initialState(members: Member[], meId: string, e?: ExpenseDetail): FormState {
  const ids = members.map((m) => m.id);
  const base: FormState = {
    amount: '',
    title: '',
    category: 'food',
    when: toLocalInput(new Date()),
    multiPayer: false,
    payer: meId,
    payerAmounts: {},
    method: 'equal',
    included: Object.fromEntries(ids.map((id) => [id, true])),
    values: {},
    itemized: emptyItems(members),
  };
  if (!e) return base;
  // An itemised expense without stored items (shouldn't happen) falls back to exact amounts.
  const method = (e.split_method === 'items' && !e.items.length ? 'exact' : e.split_method) as Method;
  return {
    ...base,
    amount: minorToInput(e.amount_minor),
    title: e.title,
    category: (CATEGORIES as readonly string[]).includes(e.category) ? (e.category as FormState['category']) : 'other',
    when: toLocalInput(new Date(e.occurred_at)),
    multiPayer: e.payers.length > 1,
    payer: e.payers[0]?.member_id ?? meId,
    payerAmounts: Object.fromEntries(e.payers.map((p) => [p.member_id, minorToInput(p.amount_minor)])),
    method,
    itemized: method === 'items' ? itemsFromExpense(e, members) : base.itemized,
    included: Object.fromEntries(ids.map((id) => [id, e.participants.some((p) => p.member_id === id)])),
    values: Object.fromEntries(
      e.participants.map((p) => [
        p.member_id,
        method === 'exact' ? minorToInput(p.amount_minor)
          : method === 'percent' ? (Number(p.split_input ?? 0) / 100).toString()
          : method === 'shares' ? String(p.split_input ?? '1') : '',
      ]),
    ),
  };
}

function ExpenseForm({ existing }: { existing?: ExpenseDetail }) {
  const { detail, me, nameOf } = useSpace();
  const navigate = useNavigate();
  const create = useCommand('createExpense');
  const update = useCommand('updateExpense');
  const active = detail.members.filter((m) => m.status === 'active');
  // When editing, keep anyone already on the expense visible even if they've since left.
  const people = existing
    ? detail.members.filter((m) => m.status === 'active' || existing.participants.some((p) => p.member_id === m.id) || existing.payers.some((p) => p.member_id === m.id))
    : active;
  const [s, setS] = useState<FormState>(() => initialState(people, me.id, existing));
  const [requestId] = useState(() => crypto.randomUUID());
  const [tried, setTried] = useState(false);
  const seed = existing?.client_request_id ?? requestId;
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setS((x) => ({ ...x, [k]: v }));

  const itemSpec = useMemo(() => (s.method === 'items' ? itemsToSpec(s.itemized) : null), [s.method, s.itemized]);
  // In items mode the total is the bill itself: items plus charges.
  const total = useMemo(() => {
    if (s.method === 'items') return itemSpec && itemSpec.total > 0n ? itemSpec.total : null;
    const r = parseAmount(s.amount);
    return r.ok && r.value > 0n ? r.value : null;
  }, [s.amount, s.method, itemSpec]);

  // Build the same objects the server builds, so the preview IS the result.
  const draft = useMemo(() => {
    if (total === null) return null;
    const payers = s.multiPayer
      ? people.flatMap((m) => {
          const r = parseAmount(s.payerAmounts[m.id] ?? '');
          return r.ok && r.value > 0n ? [{ memberId: m.id, amount: r.value }] : [];
        })
      : [{ memberId: s.payer, amount: total }];
    const valued = (parse: (v: string) => bigint | null) =>
      people.flatMap((m) => {
        const v = parse(s.values[m.id] ?? '');
        return v !== null && v > 0n ? [{ memberId: m.id, v }] : [];
      });
    const amountOf = (t: string) => { const r = parseAmount(t); return r.ok ? r.value : null; };
    const bpsOf = (t: string) => { const r = parsePercent(t); return r.ok ? r.value : null; };
    const weightOf = (t: string) => (/^\d{1,4}$/.test(t.trim()) ? BigInt(t.trim()) : null);
    let split: SplitSpec;
    if (s.method === 'equal') split = { method: 'equal', participants: people.filter((m) => s.included[m.id]).map((m) => m.id) };
    else if (s.method === 'exact') split = { method: 'exact', amounts: valued(amountOf).map((x) => ({ memberId: x.memberId, amount: x.v })) };
    else if (s.method === 'percent') split = { method: 'percent', bps: valued(bpsOf).map((x) => ({ memberId: x.memberId, bps: x.v })) };
    else if (s.method === 'shares') split = { method: 'shares', weights: valued(weightOf).map((x) => ({ memberId: x.memberId, weight: x.v })) };
    else split = { method: 'items', items: itemSpec!.items, charges: itemSpec!.charges };
    return { payers, split, built: buildExpense({ total, payers, split, seed }) };
  }, [total, s, people, seed, itemSpec]);

  const shareOf = new Map(draft?.built.ok ? draft.built.value.participants.map((p) => [p.memberId, p.share]) : []);
  const titleError = tried && !s.title.trim() ? 'What was it for?' : undefined;
  const amountError = tried && total === null ? 'Enter an amount, like 450 or 99.50' : undefined;
  const splitError = draft && !draft.built.ok ? draft.built.errors[0]?.message : undefined;
  const mutation = existing ? update : create;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (!draft || !draft.built.ok || !s.title.trim()) return;
    const str = (x: bigint) => x.toString();
    const split: CommandInput<'createExpense'>['split'] =
      draft.split.method === 'equal' ? { method: 'equal', participants: draft.split.participants }
      : draft.split.method === 'exact' ? { method: 'exact', amounts: draft.split.amounts.map((a) => ({ memberId: a.memberId, amount: str(a.amount) })) }
      : draft.split.method === 'percent' ? { method: 'percent', bps: draft.split.bps.map((a) => ({ memberId: a.memberId, bps: str(a.bps) })) }
      : draft.split.method === 'shares' ? { method: 'shares', weights: draft.split.weights.map((a) => ({ memberId: a.memberId, weight: str(a.weight) })) }
      : {
          method: 'items',
          items: draft.split.items.map((i) => ({ id: i.id, name: i.name ?? 'Item', amount: str(i.amount), assignees: i.assignees.map((a) => ({ memberId: a.memberId, weight: str(a.weight) })) })),
          charges: draft.split.charges.map((c) => ({ id: c.id, kind: c.kind, amount: str(c.amount), allocation: c.allocation === 'custom' ? 'equal' : c.allocation })),
        };
    const fields = {
      title: s.title.trim(),
      category: s.category,
      amount: str(total!),
      occurredAt: new Date(s.when).toISOString(),
      payers: draft.payers.map((p) => ({ memberId: p.memberId, amount: str(p.amount) })),
      split,
      seed,
    };
    try {
      if (existing) {
        await update.mutateAsync({ expenseId: existing.id, expectedRevision: existing.revision, ...fields });
        navigate(`/spaces/${detail.space.id}/expenses/${existing.id}`, { replace: true });
      } else {
        await create.mutateAsync({ spaceId: detail.space.id, clientRequestId: requestId, ...fields });
        navigate(`/spaces/${detail.space.id}`, { replace: true });
      }
    } catch {
      /* shown below */
    }
  };

  const payerSum = s.multiPayer ? draft?.payers.reduce((a, p) => a + p.amount, 0n) ?? 0n : total ?? 0n;
  const assigned =
    s.method === 'exact' ? people.reduce((a, m) => { const r = parseAmount(s.values[m.id] ?? ''); return a + (r.ok ? r.value : 0n); }, 0n)
    : s.method === 'percent' ? people.reduce((a, m) => { const r = parsePercent(s.values[m.id] ?? ''); return a + (r.ok ? r.value : 0n); }, 0n)
    : 0n;

  return (
    <>
      <PageHeader title={existing ? 'Edit expense' : 'Add expense'} subtitle={existing ? 'Everyone affected will be notified. The old version is kept in the history.' : undefined} />
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Card>
          <CardBody className="space-y-4">
            {s.method === 'items' ? (
              <div>
                <p className="text-sm font-medium">Amount</p>
                <p className="mt-1 text-3xl font-extrabold tabular" aria-live="polite">{total !== null ? formatMinor(total) : '₹0'}</p>
                <p className="text-xs text-ink-muted">Worked out from the items and charges below.</p>
              </div>
            ) : (
            <Field label="Amount" error={amountError}>
              {(p) => (
                <div className="relative">
                  <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-2xl font-bold text-ink-muted">₹</span>
                  <Input {...p} inputMode="decimal" autoFocus={!existing} placeholder="0" value={s.amount} onChange={(e) => set('amount', e.target.value)}
                    className="h-16 pl-10 text-3xl font-extrabold tabular" />
                </div>
              )}
            </Field>
            )}
            <Field label="What for?" error={titleError}>
              {(p) => <Input {...p} placeholder="Lunch, auto, movie…" maxLength={120} value={s.title} onChange={(e) => set('title', e.target.value)} />}
            </Field>
            <div>
              <p className="mb-2 text-sm font-medium">Category</p>
              <div className="flex flex-wrap gap-2">
                {CATEGORIES.map((c) => {
                  const m = CATEGORY_META[c]!;
                  return (
                    <button key={c} type="button" aria-pressed={s.category === c} onClick={() => set('category', c)}
                      className={cn('flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-medium transition-colors',
                        s.category === c ? 'border-accent bg-accent-soft text-accent' : 'border-border text-ink-muted hover:bg-surface-2')}>
                      <m.icon className="size-4" aria-hidden /> {m.label}
                    </button>
                  );
                })}
              </div>
            </div>
            <Field label="When">{(p) => <Input {...p} type="datetime-local" value={s.when} max={toLocalInput(new Date(Date.now() + 86_400_000))} onChange={(e) => set('when', e.target.value)} />}</Field>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Who paid?" action={
            <label className="flex items-center gap-2 text-sm text-ink-muted">
              <input type="checkbox" className="size-4 accent-[var(--accent)]" checked={s.multiPayer} onChange={(e) => set('multiPayer', e.target.checked)} />
              More than one person
            </label>
          } />
          <CardBody>
            {!s.multiPayer ? (
              <div className="flex flex-wrap gap-2">
                {people.filter((m) => m.status === 'active').map((m) => (
                  <PersonChip key={m.id} m={m} label={nameOf(m.id)} selected={s.payer === m.id} onClick={() => set('payer', m.id)} />
                ))}
              </div>
            ) : (
              <div className="space-y-2">
                {people.map((m) => (
                  <MoneyRow key={m.id} m={m} label={nameOf(m.id)} value={s.payerAmounts[m.id] ?? ''} onChange={(v) => set('payerAmounts', { ...s.payerAmounts, [m.id]: v })} />
                ))}
                {total !== null && payerSum !== total && (
                  <p className="text-sm text-owe">{payerSum < total ? `${formatMinor(total - payerSum)} still to assign` : `${formatMinor(payerSum - total)} too much`}</p>
                )}
              </div>
            )}
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Split" />
          <CardBody className="space-y-4">
            <div role="radiogroup" aria-label="Split method" className="grid grid-cols-5 gap-1 rounded-control bg-surface-2 p-1">
              {METHODS.map((m) => (
                <button key={m.value} type="button" role="radio" aria-checked={s.method === m.value}
                  onClick={() => setS((x) => ({ ...x, method: m.value, values: m.value === 'shares' ? Object.fromEntries(people.map((p) => [p.id, x.values[p.id] && x.method === 'shares' ? x.values[p.id]! : '1'])) : x.method === m.value ? x.values : {} }))}
                  className={cn('h-10 rounded-[10px] text-sm font-semibold transition-colors', s.method === m.value ? 'bg-surface text-ink shadow-card' : 'text-ink-muted hover:text-ink')}>
                  {m.label}
                </button>
              ))}
            </div>
            <p className="text-xs text-ink-muted">{METHODS.find((m) => m.value === s.method)!.hint}</p>

            {s.method === 'items' && <ItemsEditor people={people} value={s.itemized} onChange={(v) => set('itemized', v)} nameOf={nameOf} />}
            {s.method === 'items' ? (
              <ul className="divide-y divide-border rounded-control border border-border" aria-label="Each person pays">
                {people.filter((m) => shareOf.has(m.id)).map((m) => (
                  <li key={m.id} className="flex items-center gap-3 px-3 py-2.5">
                    <Avatar name={m.display_name} size="sm" />
                    <span className="flex-1 truncate text-sm font-medium">{nameOf(m.id)}</span>
                    <span className="text-sm font-semibold tabular">{formatMinor(shareOf.get(m.id)!)}</span>
                  </li>
                ))}
                {shareOf.size === 0 && <li className="px-3 py-2.5 text-sm text-ink-faint">Add item prices to see who pays what.</li>}
              </ul>
            ) : (
            <ul className="divide-y divide-border rounded-control border border-border">
              {people.map((m) => (
                <li key={m.id} className="flex items-center gap-3 px-3 py-2.5">
                  {s.method === 'equal' ? (
                    <label className="flex flex-1 cursor-pointer items-center gap-3">
                      <input type="checkbox" className="size-5 accent-[var(--accent)]" checked={!!s.included[m.id]}
                        onChange={(e) => set('included', { ...s.included, [m.id]: e.target.checked })} />
                      <Avatar name={m.display_name} size="sm" />
                      <span className="truncate text-sm font-medium">{nameOf(m.id)}</span>
                    </label>
                  ) : (
                    <>
                      <Avatar name={m.display_name} size="sm" />
                      <span className="min-w-0 flex-1 truncate text-sm font-medium">{nameOf(m.id)}</span>
                      {s.method === 'shares' ? (
                        <Stepper value={s.values[m.id] ?? '0'} onChange={(v) => set('values', { ...s.values, [m.id]: v })} label={`Shares for ${m.display_name}`} />
                      ) : (
                        <div className="relative w-28">
                          <Input aria-label={`${s.method === 'percent' ? 'Percent' : 'Amount'} for ${m.display_name}`} inputMode="decimal"
                            value={s.values[m.id] ?? ''} onChange={(e) => set('values', { ...s.values, [m.id]: e.target.value })}
                            className={cn('h-10 text-right tabular', s.method === 'exact' ? 'pl-6' : 'pr-7')} placeholder="0" />
                          <span className={cn('pointer-events-none absolute top-1/2 -translate-y-1/2 text-sm text-ink-muted', s.method === 'exact' ? 'left-2.5' : 'right-2.5')}>
                            {s.method === 'exact' ? '₹' : '%'}
                          </span>
                        </div>
                      )}
                    </>
                  )}
                  <span className={cn('w-24 text-right text-sm font-semibold tabular', shareOf.has(m.id) ? 'text-ink' : 'text-ink-faint')}>
                    {shareOf.has(m.id) ? formatMinor(shareOf.get(m.id)!) : '—'}
                  </span>
                </li>
              ))}
            </ul>
            )}
            {s.method === 'exact' && total !== null && assigned !== total && (
              <p className="text-sm text-owe">{assigned < total ? `${formatMinor(total - assigned)} left to assign` : `${formatMinor(assigned - total)} over the total`}</p>
            )}
            {s.method === 'percent' && assigned !== 10_000n && (
              <p className="text-sm text-owe">{assigned < 10_000n ? `${formatPct(10_000n - assigned)} left` : `${formatPct(assigned - 10_000n)} over 100%`}</p>
            )}
            {tried && splitError && <p role="alert" className="text-sm text-danger">{splitError}</p>}
            {draft?.built.ok && shareOf.size > 1 && new Set([...shareOf.values()]).size > 1 && s.method === 'equal' && (
              <p className="text-xs text-ink-faint">Amounts differ by a paisa so the total adds up exactly.</p>
            )}
          </CardBody>
        </Card>

        <FormError message={mutation.error ? errorMessage(mutation.error) : null} />
        <div className="flex gap-3">
          <Button type="button" variant="secondary" onClick={() => navigate(-1)}>Cancel</Button>
          <Button type="submit" block size="lg" loading={mutation.isPending}>{existing ? 'Save changes' : 'Save expense'}</Button>
        </div>
      </form>
    </>
  );
}

const formatPct = (bps: bigint) => `${bps / 100n}${bps % 100n ? '.' + String(bps % 100n).padStart(2, '0') : ''}%`;

function PersonChip({ m, label, selected, onClick }: { m: Member; label: string; selected: boolean; onClick: () => void }) {
  return (
    <button type="button" aria-pressed={selected} onClick={onClick}
      className={cn('flex items-center gap-2 rounded-full border py-1 pl-1 pr-3 text-sm font-medium transition-colors',
        selected ? 'border-accent bg-accent-soft text-accent' : 'border-border text-ink-muted hover:bg-surface-2')}>
      <Avatar name={m.display_name} size="sm" /> {label}
    </button>
  );
}

function MoneyRow({ m, label, value, onChange }: { m: Member; label: string; value: string; onChange: (v: string) => void }) {
  return (
    <div className="flex items-center gap-3">
      <Avatar name={m.display_name} size="sm" />
      <span className="flex-1 truncate text-sm font-medium">{label}</span>
      <div className="relative w-32">
        <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-sm text-ink-muted">₹</span>
        <Input aria-label={`Paid by ${m.display_name}`} inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value)} className="h-10 pl-6 text-right tabular" placeholder="0" />
      </div>
    </div>
  );
}

function Stepper({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  const n = Number.parseInt(value || '0', 10) || 0;
  return (
    <div className="flex items-center gap-1" role="group" aria-label={label}>
      <button type="button" aria-label="Fewer shares" onClick={() => onChange(String(Math.max(0, n - 1)))} className="flex size-8 items-center justify-center rounded-full border border-border hover:bg-surface-2"><Minus className="size-4" /></button>
      <span className="w-6 text-center text-sm font-semibold tabular" aria-live="polite">{n}</span>
      <button type="button" aria-label="More shares" onClick={() => onChange(String(Math.min(99, n + 1)))} className="flex size-8 items-center justify-center rounded-full border border-border hover:bg-surface-2"><Plus className="size-4" /></button>
    </div>
  );
}
