import type { Goal } from '@settlekar/api';
import { formatMinor, parseAmount } from '@settlekar/money';
import { Archive, ArrowLeft, Gift, Hourglass, Minus, PartyPopper, PiggyBank, Plus, Target, Trophy } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/field';
import { Badge, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { Money } from '@/components/ui/money';
import { Sheet } from '@/components/ui/sheet';
import { FormError } from '@/features/auth/auth-pages';
import { backend } from '@/lib/backend';
import { cn } from '@/lib/cn';
import { errorMessage, useRead, useWrite } from '@/lib/data';
import { formatWhen } from '@/lib/format';

/** Progress ring. Animates its fill unless the user prefers reduced motion (handled globally). */
export function ProgressRing({ saved, target, size = 64, stroke = 7 }: { saved: bigint; target: bigint; size?: number; stroke?: number }) {
  const pct = target > 0n ? Math.min(100, Number((saved * 1000n) / target) / 10) : 0;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`${pct}% saved`} className="shrink-0 -rotate-90">
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--surface-2)" strokeWidth={stroke} />
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={pct >= 100 ? 'var(--owed)' : 'var(--accent)'} strokeWidth={stroke}
        strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - pct / 100)} className="transition-[stroke-dashoffset] duration-700 ease-out" />
      <text x="50%" y="50%" dominantBaseline="central" textAnchor="middle" className="rotate-90 fill-[var(--ink)] text-[13px] font-bold"
        style={{ transformOrigin: 'center', fontSize: size / 4.6 }}>
        {Math.floor(pct)}%
      </text>
    </svg>
  );
}

const reached = (g: Goal) => g.saved_minor >= g.target_minor;

export function GoalsHome() {
  const goals = useRead('api_goals', {});
  const list = goals.data ?? [];
  const active = list.filter((g) => g.status !== 'archived');
  const archived = list.filter((g) => g.status === 'archived');
  const totalSaved = active.reduce((a, g) => a + g.saved_minor, 0n);

  return (
    <>
      <PageHeader
        title="Goals"
        subtitle={active.length ? <>You’ve set aside <Money minor={totalSaved} className="font-semibold text-ink" /> so far.</> : 'Save for the things that matter to you.'}
        action={active.length ? <Button asChild size="sm"><Link to="/goals/new"><Plus className="size-4" aria-hidden /> New goal</Link></Button> : undefined}
      />
      {/* the three Phase 5–6 tools sit together above the goals */}
      <div className="mb-4 grid grid-cols-3 gap-2">
        {[
          { to: '/goals/spend-with-purpose', icon: Hourglass, label: 'Before you spend' },
          { to: '/goals/wishlist', icon: Gift, label: 'Wishlist' },
          { to: '/goals/challenges', icon: Trophy, label: 'Challenges' },
        ].map((x) => (
          <Link key={x.to} to={x.to} className="flex flex-col items-center gap-1.5 rounded-card border border-border bg-surface p-3 text-center text-xs font-semibold transition-colors hover:border-accent/40 hover:bg-accent-soft/40">
            <x.icon className="size-5 text-accent" aria-hidden /> {x.label}
          </Link>
        ))}
      </div>
      {goals.isPending ? (
        <Skeleton className="h-24 rounded-card" />
      ) : active.length === 0 ? (
        <Card>
          <EmptyState icon={Target} title="Set your first goal" body="A bike, a trip, a new phone. Add a target and watch it fill up as you put money aside."
            action={<Button asChild><Link to="/goals/new"><PiggyBank className="size-4" aria-hidden /> Create a goal</Link></Button>} />
        </Card>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">{active.map((g) => <GoalCard key={g.id} g={g} />)}</div>
      )}
      {archived.length > 0 && (
        <>
          <h2 className="mb-2 mt-8 text-sm font-semibold text-ink-muted">Archived</h2>
          <div className="grid gap-3 opacity-70 sm:grid-cols-2">{archived.map((g) => <GoalCard key={g.id} g={g} />)}</div>
        </>
      )}
    </>
  );
}

function GoalCard({ g }: { g: Goal }) {
  return (
    <Link to={`/goals/${g.id}`}>
      <Card className="flex items-center gap-4 p-4 transition-colors hover:border-accent/40">
        <ProgressRing saved={g.saved_minor} target={g.target_minor} />
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2 truncate font-semibold">
            {g.name} {reached(g) && <Badge tone="owed"><PartyPopper className="size-3" aria-hidden /> Reached</Badge>}
          </p>
          <p className="text-sm text-ink-muted"><Money minor={g.saved_minor} className="font-semibold text-ink" /> of <Money minor={g.target_minor} /></p>
          {g.deadline && <p className="text-xs text-ink-faint">by {new Date(g.deadline).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}</p>}
        </div>
      </Card>
    </Link>
  );
}

// ---------------------------------------------------------------------------------------------

export function NewGoalPage() {
  const navigate = useNavigate();
  const create = useWrite(async (v: { name: string; target: bigint; deadline: string | null }) => {
    const id = await backend.writes.createGoal(v);
    navigate(`/goals/${id}`, { replace: true });
  });
  const [name, setName] = useState('');
  const [target, setTarget] = useState('');
  const [deadline, setDeadline] = useState('');
  const [tried, setTried] = useState(false);
  const parsed = parseAmount(target);
  const value = parsed.ok && parsed.value > 0n ? parsed.value : null;
  const today = new Date().toISOString().slice(0, 10);

  return (
    <>
      <PageHeader title="New goal" subtitle="Money you put towards a goal stays in your balance. It’s just set aside." />
      <Card>
        <CardBody>
          <form className="space-y-4" noValidate onSubmit={(e) => {
            e.preventDefault();
            setTried(true);
            if (!name.trim() || value === null) return;
            create.mutate([{ name: name.trim(), target: value, deadline: deadline || null }]);
          }}>
            <FormError message={create.error ? errorMessage(create.error) : null} />
            <Field label="What are you saving for?" error={tried && !name.trim() ? 'Give it a name' : undefined}>
              {(p) => <Input {...p} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="Bike, Goa trip, new phone" autoFocus />}
            </Field>
            <Field label="Target amount" error={tried && value === null ? 'Enter how much you need' : undefined}>
              {(p) => <Input {...p} inputMode="decimal" value={target} onChange={(e) => setTarget(e.target.value)} placeholder="₹15,000" className="tabular" />}
            </Field>
            <Field label="By when? (optional)">{(p) => <Input {...p} type="date" min={today} value={deadline} onChange={(e) => setDeadline(e.target.value)} />}</Field>
            <Button type="submit" block size="lg" loading={create.isPending}>Create goal</Button>
          </form>
        </CardBody>
      </Card>
    </>
  );
}

// ---------------------------------------------------------------------------------------------

/** "Save ₹520 a week to make it by 1 Mar", based on what's left and the time remaining. */
function pace(g: Goal): string | null {
  if (!g.deadline || reached(g)) return null;
  const left = g.target_minor - g.saved_minor;
  const days = Math.ceil((new Date(g.deadline).getTime() - Date.now()) / 86_400_000);
  const by = new Date(g.deadline).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
  if (days <= 0) return `The date has passed. ${formatMinor(left)} still to go.`;
  const weeks = BigInt(Math.max(1, Math.ceil(days / 7)));
  const perWeek = (left + weeks - 1n) / weeks; // round up so the pace is enough
  return `About ${formatMinor(perWeek)} a week gets you there by ${by}.`;
}

export function GoalDetailPage() {
  const { gid = '' } = useParams();
  const q = useRead('api_goal', { p_goal: gid });
  const update = useWrite(backend.writes.updateGoal);
  const [sheet, setSheet] = useState<'add' | 'withdraw' | null>(null);
  const navigate = useNavigate();

  if (q.isPending) return <Skeleton className="h-80 rounded-card" />;
  const g = q.data;
  if (!g) return <FormError message="That goal doesn’t exist." />;
  const done = reached(g);
  const left = g.target_minor - g.saved_minor;
  const archived = g.status === 'archived';

  return (
    <div className="space-y-4">
      <Link to="/goals" className="inline-flex items-center gap-1 text-sm font-medium text-ink-muted hover:text-ink"><ArrowLeft className="size-4" aria-hidden /> Goals</Link>
      <Card>
        <CardBody className="flex flex-col items-center text-center">
          <ProgressRing saved={g.saved_minor} target={g.target_minor} size={148} stroke={12} />
          <h1 className="mt-4 text-2xl font-extrabold tracking-tight">{g.name}</h1>
          <p className="mt-1 text-ink-muted"><Money minor={g.saved_minor} className="text-lg font-bold text-ink" /> of <Money minor={g.target_minor} /></p>
          {done ? (
            <p className="mt-3 flex items-center gap-2 font-semibold text-owed"><PartyPopper className="size-5" aria-hidden /> You reached it. Nicely done.</p>
          ) : (
            <p className="mt-2 text-sm text-ink-muted">{formatMinor(left)} to go.{pace(g) ? ` ${pace(g)}` : ''}</p>
          )}
          {archived && <Badge className="mt-2">Archived</Badge>}
          {!archived && (
            <div className="mt-5 grid w-full max-w-sm grid-cols-2 gap-3">
              <Button onClick={() => setSheet('add')}><Plus className="size-4" aria-hidden /> Add money</Button>
              <Button variant="secondary" onClick={() => setSheet('withdraw')} disabled={g.saved_minor === 0n}><Minus className="size-4" aria-hidden /> Take out</Button>
            </div>
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="History" />
        {g.contributions.length === 0 ? (
          <p className="p-4 text-sm text-ink-muted">Nothing added yet.</p>
        ) : (
          <ul className="divide-y divide-border">
            {g.contributions.map((c) => (
              <li key={c.id} className="flex items-center justify-between px-4 py-3 text-sm">
                <span>{c.amount_minor > 0n ? 'Added' : 'Took out'} <span className="text-ink-faint">· {formatWhen(c.occurred_at)}</span></span>
                <span className={cn('font-bold tabular', c.amount_minor > 0n ? 'text-accent' : 'text-ink-muted')}>
                  {c.amount_minor > 0n ? '+' : '−'}{formatMinor(c.amount_minor < 0n ? -c.amount_minor : c.amount_minor)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <div className="flex flex-wrap gap-2">
        {!archived && (
          <Button variant="ghost" size="sm" loading={update.isPending}
            onClick={async () => {
              if (g.saved_minor > 0n && !confirm(`Archive “${g.name}”? The ${formatMinor(g.saved_minor)} set aside goes back to “available”.`)) return;
              if (g.saved_minor > 0n) await backend.writes.contribute(g.id, -g.saved_minor, crypto.randomUUID());
              await update.mutateAsync([g.id, { status: 'archived' }]);
              navigate('/goals');
            }}>
            <Archive className="size-4" aria-hidden /> Archive goal
          </Button>
        )}
        {archived && <Button variant="ghost" size="sm" onClick={() => update.mutate([g.id, { status: 'active' }])}>Restore goal</Button>}
      </div>
      {update.error && <FormError message={errorMessage(update.error)} />}

      <ContributeSheet goal={g} mode={sheet} onClose={() => setSheet(null)} />
    </div>
  );
}

function ContributeSheet({ goal, mode, onClose }: { goal: Goal; mode: 'add' | 'withdraw' | null; onClose: () => void }) {
  const contribute = useWrite(backend.writes.contribute);
  const [amount, setAmount] = useState('');
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const parsed = parseAmount(amount);
  const value = parsed.ok && parsed.value > 0n ? parsed.value : null;
  const tooMuch = mode === 'withdraw' && value !== null && value > goal.saved_minor;
  const left = goal.target_minor - goal.saved_minor;

  const close = () => {
    setAmount('');
    setRequestId(crypto.randomUUID());
    contribute.reset();
    onClose();
  };

  return (
    <Sheet open={mode !== null} onOpenChange={(o) => !o && close()}
      title={mode === 'withdraw' ? `Take money out of ${goal.name}` : `Add to ${goal.name}`}
      description={mode === 'withdraw' ? `You have ${formatMinor(goal.saved_minor)} set aside here.` : 'This doesn’t spend anything. The money stays in your balance, set aside for this goal.'}>
      <form className="space-y-4" onSubmit={async (e) => {
        e.preventDefault();
        if (value === null || tooMuch || !mode) return;
        await contribute.mutateAsync([goal.id, mode === 'withdraw' ? -value : value, requestId]);
        close();
      }}>
        <FormError message={contribute.error ? errorMessage(contribute.error) : null} />
        <Field label="Amount" error={tooMuch ? `You can take out at most ${formatMinor(goal.saved_minor)}` : undefined}>
          {(p) => <Input {...p} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="₹0" className="tabular" autoFocus />}
        </Field>
        {mode === 'add' && left > 0n && (
          <div className="flex flex-wrap gap-2">
            {[10000n, 50000n, left].filter((v, i, a) => v > 0n && v <= left && a.indexOf(v) === i).map((v) => (
              <button key={v.toString()} type="button" onClick={() => setAmount((v / 100n).toString() + (v % 100n ? `.${String(v % 100n).padStart(2, '0')}` : ''))}
                className="rounded-full border border-border px-3 py-1.5 text-sm font-medium text-ink-muted hover:bg-surface-2">
                {v === left ? `All that’s left (${formatMinor(v)})` : formatMinor(v)}
              </button>
            ))}
          </div>
        )}
        <Button type="submit" block loading={contribute.isPending} disabled={value === null || tooMuch}>
          {mode === 'withdraw' ? 'Take out' : 'Add money'}
        </Button>
      </form>
    </Sheet>
  );
}
