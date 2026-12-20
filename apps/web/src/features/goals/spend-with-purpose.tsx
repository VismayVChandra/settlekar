import type { DecisionOutcome } from '@settlekar/api';
import { formatMinor, parseAmount } from '@settlekar/money';
import { ArrowLeft, Check, PiggyBank, ShoppingBag, SkipForward, Split } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/field';
import { PageHeader } from '@/components/ui/misc';
import { Money } from '@/components/ui/money';
import { FormError } from '@/features/auth/auth-pages';
import { backend } from '@/lib/backend';
import { cn } from '@/lib/cn';
import { errorMessage, useRead, useWrite } from '@/lib/data';
import { formatWhen } from '@/lib/format';
import { ProgressRing } from './goals-pages';

const OUTCOME_TEXT: Record<DecisionOutcome, string> = {
  spent: 'Spent it',
  redirected: 'Saved it',
  partial: 'Saved part',
  skipped: 'Skipped it',
};

/**
 * "Before you spend ₹70…": a pause, not a lecture. Four equal choices; "spend it" is always one
 * tap. Only redirecting raises a goal. Skipping is remembered as money you chose not to spend,
 * but it never inflates "saved", because nothing was actually set aside.
 */
export function SpendWithPurposePage() {
  const goals = useRead('api_goals', {});
  const stats = useRead('api_spend_decisions', { p_limit: 8 });
  const decide = useWrite(backend.writes.spendDecision);
  const active = (goals.data ?? []).filter((g) => g.status === 'active');

  const [amount, setAmount] = useState('');
  const [what, setWhat] = useState('');
  const [goalId, setGoalId] = useState<string>('');
  const [partial, setPartial] = useState<string | null>(null);
  const [done, setDone] = useState<{ outcome: DecisionOutcome; amount: bigint; redirected: bigint; goal?: string } | null>(null);
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());

  const parsed = parseAmount(amount);
  const value = parsed.ok && parsed.value > 0n ? parsed.value : null;
  const goal = active.find((g) => g.id === goalId) ?? active[0];
  const partialParsed = partial !== null ? parseAmount(partial) : null;
  const partialValue = partialParsed?.ok ? partialParsed.value : null;
  const partialOk = value !== null && partialValue !== null && partialValue > 0n && partialValue < value;

  const reset = () => {
    setAmount('');
    setWhat('');
    setPartial(null);
    setRequestId(crypto.randomUUID());
    decide.reset();
  };

  const go = async (outcome: DecisionOutcome) => {
    if (value === null) return;
    const redirected = outcome === 'redirected' ? value : outcome === 'partial' ? partialValue ?? 0n : 0n;
    await decide.mutateAsync([{
      clientRequestId: requestId,
      amount: value,
      description: what.trim() || null,
      outcome,
      ...(outcome === 'partial' ? { redirected } : {}),
      goalId: redirected > 0n ? goal?.id ?? null : null,
    }]);
    setDone({ outcome, amount: value, redirected, ...(redirected > 0n && goal ? { goal: goal.name } : {}) });
    reset();
  };

  return (
    <>
      <Link to="/goals" className="mb-3 inline-flex items-center gap-1 text-sm font-medium text-ink-muted hover:text-ink"><ArrowLeft className="size-4" aria-hidden /> Goals</Link>
      <PageHeader title="Before you spend…" subtitle="A five-second pause. Whatever you pick is fine." />

      {done && (
        <Card className="mb-4 border-owed/30 bg-owed-soft">
          <CardBody className="flex items-start gap-3">
            <Check className="mt-0.5 size-5 text-owed" aria-hidden />
            <p className="text-sm">
              {done.outcome === 'spent' && <>Recorded {formatMinor(done.amount)} as an expense. Enjoy it.</>}
              {done.outcome === 'redirected' && <>{formatMinor(done.redirected)} set aside for {done.goal}.</>}
              {done.outcome === 'partial' && <>{formatMinor(done.redirected)} set aside for {done.goal}, and {formatMinor(done.amount - done.redirected)} recorded as an expense.</>}
              {done.outcome === 'skipped' && <>Noted. {formatMinor(done.amount)} stays in your pocket.</>}
            </p>
          </CardBody>
        </Card>
      )}

      <Card>
        <CardBody className="space-y-4">
          <FormError message={decide.error ? errorMessage(decide.error) : null} />
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="How much?">{(p) => <Input {...p} inputMode="decimal" value={amount} onChange={(e) => { setAmount(e.target.value); setDone(null); }} placeholder="₹70" className="tabular" autoFocus />}</Field>
            <Field label="On what? (optional)">{(p) => <Input {...p} value={what} maxLength={200} onChange={(e) => setWhat(e.target.value)} placeholder="Cold coffee" />}</Field>
          </div>

          {active.length > 0 ? (
            <div className="flex items-center gap-4 rounded-card bg-surface-2/60 p-3">
              {goal && <ProgressRing saved={goal.saved_minor + (value ?? 0n)} target={goal.target_minor} size={56} stroke={6} />}
              <div className="min-w-0 flex-1 text-sm">
                {active.length > 1 ? (
                  <label className="block">
                    <span className="sr-only">Goal</span>
                    <select value={goal?.id} onChange={(e) => setGoalId(e.target.value)} className="h-9 w-full rounded-control border border-border bg-surface px-2 font-semibold">
                      {active.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                    </select>
                  </label>
                ) : <p className="font-semibold">{goal?.name}</p>}
                {goal && (
                  <p className="mt-1 text-ink-muted">
                    <Money minor={goal.saved_minor} /> of <Money minor={goal.target_minor} />
                    {value !== null && <> → <strong className="text-ink tabular">{formatMinor(goal.saved_minor + value)}</strong> if you save it</>}
                  </p>
                )}
              </div>
            </div>
          ) : (
            <p className="rounded-card bg-surface-2/60 p-3 text-sm text-ink-muted">
              <Link to="/goals/new" className="font-semibold text-accent hover:underline">Create a goal</Link> to be able to put this money towards something.
            </p>
          )}

          <div className="grid grid-cols-2 gap-2">
            <Choice icon={ShoppingBag} label="Spend it" onClick={() => void go('spent')} disabled={value === null} busy={decide.isPending} />
            <Choice icon={PiggyBank} label="Save it instead" onClick={() => void go('redirected')} disabled={value === null || !goal} busy={decide.isPending} />
            <Choice icon={Split} label="Save part of it" onClick={() => setPartial(partial === null ? '' : null)} disabled={value === null || !goal} busy={false} pressed={partial !== null} />
            <Choice icon={SkipForward} label="Skip it" onClick={() => void go('skipped')} disabled={value === null} busy={decide.isPending} />
          </div>

          {partial !== null && value !== null && (
            <div className="flex items-end gap-2">
              <div className="flex-1">
                <Field label={`How much goes to ${goal?.name}?`} error={partial && !partialOk ? `Between ₹1 and ${formatMinor(value - 1n)}` : undefined}>
                  {(p) => <Input {...p} inputMode="decimal" value={partial} onChange={(e) => setPartial(e.target.value)} placeholder="₹20" className="tabular" autoFocus />}
                </Field>
              </div>
              <Button onClick={() => void go('partial')} disabled={!partialOk} loading={decide.isPending}>Save</Button>
            </div>
          )}
        </CardBody>
      </Card>

      {stats.data && stats.data.count > 0 && (
        <Card className="mt-4">
          <CardHeader title="Your pauses so far" />
          <CardBody className="grid grid-cols-2 gap-4 pt-2">
            <div>
              <p className="text-sm text-ink-muted">Put towards goals</p>
              <Money minor={stats.data.redirected_minor} className="text-2xl font-bold" />
            </div>
            <div>
              <p className="text-sm text-ink-muted">Chose not to spend</p>
              <Money minor={stats.data.skipped_minor} className="text-2xl font-bold" />
            </div>
          </CardBody>
          <ul className="divide-y divide-border border-t border-border">
            {stats.data.recent.map((d) => (
              <li key={d.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                <span className="min-w-0 truncate">{d.description || 'Something'} <span className="text-ink-faint">· {formatWhen(d.created_at)}</span></span>
                <span className="shrink-0 text-ink-muted">
                  {OUTCOME_TEXT[d.outcome]}{d.redirected_minor > 0n ? ` · ${formatMinor(d.redirected_minor)} to ${d.goal_name ?? 'a goal'}` : ''}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}

function Choice({ icon: Icon, label, onClick, disabled, busy, pressed }: { icon: typeof PiggyBank; label: string; onClick: () => void; disabled: boolean; busy: boolean; pressed?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled || busy} aria-pressed={pressed}
      className={cn('flex h-16 flex-col items-center justify-center gap-1 rounded-card border text-sm font-semibold transition-colors disabled:opacity-40',
        pressed ? 'border-accent bg-accent-soft text-accent' : 'border-border bg-surface hover:border-accent/40 hover:bg-surface-2')}>
      <Icon className="size-5" aria-hidden /> {label}
    </button>
  );
}
