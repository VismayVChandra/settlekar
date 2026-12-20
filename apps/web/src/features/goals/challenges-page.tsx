import type { Challenge, ChallengeTemplate } from '@settlekar/api';
import { formatMinor, parseAmount } from '@settlekar/money';
import { ArrowLeft, CalendarOff, CircleCheck, CircleSlash, PiggyBank, Plus, Trophy, Wallet } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { Card, CardBody } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/field';
import { Badge, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { Sheet } from '@/components/ui/sheet';
import { FormError } from '@/features/auth/auth-pages';
import { backend } from '@/lib/backend';
import { cn } from '@/lib/cn';
import { errorMessage, useRead, useWrite } from '@/lib/data';
import { CATEGORY_META } from '@/lib/format';

const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;
const ymd = (d: Date) => d.toLocaleDateString('en-CA'); // local YYYY-MM-DD
const fmt = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

const TEMPLATES: { key: ChallengeTemplate; icon: typeof Trophy; title: string; body: string }[] = [
  { key: 'no_spend_days', icon: CalendarOff, title: 'No-spend days', body: 'A few days where you don’t spend anything (group bills count too).' },
  { key: 'category_cap', icon: Wallet, title: 'Spend less on one thing', body: 'Keep one category, like Food, under an amount.' },
  { key: 'save_amount', icon: PiggyBank, title: 'Save an amount', body: 'Put a set amount into your goals.' },
];

/** Time windows, all starting today in the viewer's own calendar. */
function periods() {
  const t = new Date();
  const add = (n: number) => new Date(t.getFullYear(), t.getMonth(), t.getDate() + n);
  const endOfWeek = add((7 - t.getDay()) % 7); // through Sunday
  const endOfMonth = new Date(t.getFullYear(), t.getMonth() + 1, 0);
  return [
    { key: 'week', label: 'Rest of this week', from: ymd(t), to: ymd(endOfWeek) },
    { key: '7', label: 'Next 7 days', from: ymd(t), to: ymd(add(6)) },
    { key: 'month', label: 'Rest of this month', from: ymd(t), to: ymd(endOfMonth) },
    { key: '30', label: 'Next 30 days', from: ymd(t), to: ymd(add(29)) },
  ];
}
const spanDays = (from: string, to: string) => Math.round((new Date(`${to}T00:00:00`).getTime() - new Date(`${from}T00:00:00`).getTime()) / 86_400_000) + 1;

function title(c: Challenge): string {
  if (c.template === 'no_spend_days') return `${c.target_days} no-spend day${c.target_days === 1 ? '' : 's'}`;
  if (c.template === 'category_cap') return `${CATEGORY_META[c.params.category ?? '']?.label ?? c.params.category} under ${formatMinor(c.target_minor ?? 0n)}`;
  return `Save ${formatMinor(c.target_minor ?? 0n)}`;
}

function progress(c: Challenge): { pct: number; text: string } {
  if (c.template === 'no_spend_days') {
    const v = c.value_days ?? 0;
    const t = c.target_days ?? 1;
    return { pct: Math.min(100, (v / t) * 100), text: `${v} of ${t} no-spend days` };
  }
  const v = c.value_minor ?? 0n;
  const t = c.target_minor ?? 1n;
  const pct = Number((v * 1000n) / (t > 0n ? t : 1n)) / 10;
  return { pct: Math.max(0, Math.min(100, pct)), text: c.template === 'category_cap' ? `${formatMinor(v)} of ${formatMinor(t)} spent` : `${formatMinor(v)} of ${formatMinor(t)} saved` };
}

const STATUS: Record<Challenge['status'], { label: string; tone: 'accent' | 'neutral' | 'owed' | 'owe'; icon: typeof Trophy }> = {
  active: { label: 'On it', tone: 'accent', icon: Trophy },
  upcoming: { label: 'Starts soon', tone: 'neutral', icon: Trophy },
  completed: { label: 'Done', tone: 'owed', icon: CircleCheck },
  failed: { label: 'Didn’t make it', tone: 'owe', icon: CircleSlash },
  abandoned: { label: 'Stopped', tone: 'neutral', icon: CircleSlash },
};

export function ChallengesPage() {
  const q = useRead('api_challenges', { p_tz: TZ });
  const [starting, setStarting] = useState(false);
  const list = q.data ?? [];
  const current = list.filter((c) => c.status === 'active' || c.status === 'upcoming');
  const past = list.filter((c) => c.status !== 'active' && c.status !== 'upcoming');

  return (
    <>
      <Link to="/goals" className="mb-3 inline-flex items-center gap-1 text-sm font-medium text-ink-muted hover:text-ink"><ArrowLeft className="size-4" aria-hidden /> Goals</Link>
      <PageHeader title="Challenges" subtitle="Small, short experiments. Progress updates itself from what you record."
        action={<Button size="sm" onClick={() => setStarting(true)}><Plus className="size-4" aria-hidden /> Start one</Button>} />
      {q.isPending ? (
        <Skeleton className="h-32 rounded-card" />
      ) : current.length === 0 ? (
        <Card>
          <EmptyState icon={Trophy} title="No challenge running" body="Try a week with three no-spend days, or keep Food under a budget this month. There’s no penalty for not making it."
            action={<Button onClick={() => setStarting(true)}><Plus className="size-4" aria-hidden /> Start a challenge</Button>} />
        </Card>
      ) : (
        <ul className="space-y-3">{current.map((c) => <li key={c.id}><ChallengeCard c={c} /></li>)}</ul>
      )}
      {past.length > 0 && (
        <>
          <h2 className="mb-2 mt-8 text-sm font-semibold text-ink-muted">Past challenges</h2>
          <ul className="space-y-3">{past.map((c) => <li key={c.id}><ChallengeCard c={c} /></li>)}</ul>
        </>
      )}
      <StartSheet open={starting} onOpenChange={setStarting} />
    </>
  );
}

function ChallengeCard({ c }: { c: Challenge }) {
  const abandon = useWrite(backend.writes.abandonChallenge);
  const s = STATUS[c.status];
  const p = progress(c);
  const live = c.status === 'active' || c.status === 'upcoming';
  return (
    <Card className={cn(!live && 'opacity-80')}>
      <CardBody>
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="font-semibold">{title(c)}</p>
            <p className="text-xs text-ink-muted">{fmt(c.starts_on)} – {fmt(c.ends_on)}{c.status === 'active' ? ` · ${c.days_left === 0 ? 'last day' : `${c.days_left} day${c.days_left === 1 ? '' : 's'} left`}` : ''}</p>
          </div>
          <Badge tone={s.tone}><s.icon className="size-3" aria-hidden /> {s.label}</Badge>
        </div>
        <div className="mt-3 h-2 overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(p.pct)} aria-label={p.text}>
          <div className={cn('h-full rounded-full', c.template === 'category_cap' && c.status === 'failed' ? 'bg-owe' : 'bg-chart-1')} style={{ width: `${p.pct}%` }} />
        </div>
        <div className="mt-1.5 flex items-center justify-between gap-3">
          <p className="text-sm text-ink-muted tabular">{p.text}</p>
          {live && (
            <button type="button" className="text-xs font-medium text-ink-faint hover:text-ink hover:underline"
              onClick={() => { if (confirm('Stop this challenge?')) abandon.mutate([c.id]); }}>
              Stop
            </button>
          )}
        </div>
      </CardBody>
    </Card>
  );
}

function StartSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const start = useWrite(backend.writes.startChallenge);
  const ps = useMemo(periods, [open]);
  const [template, setTemplate] = useState<ChallengeTemplate>('no_spend_days');
  const [periodKey, setPeriodKey] = useState('7');
  const [days, setDays] = useState(3);
  const [category, setCategory] = useState('food');
  const [amount, setAmount] = useState('');
  const period = ps.find((p) => p.key === periodKey) ?? ps[1]!;
  const length = spanDays(period.from, period.to);
  const parsed = parseAmount(amount);
  const money = parsed.ok && parsed.value > 0n ? parsed.value : null;
  const valid = template === 'no_spend_days' ? days >= 1 && days <= length : money !== null;

  return (
    <Sheet open={open} onOpenChange={onOpenChange} title="Start a challenge">
      <form className="space-y-4" onSubmit={async (e) => {
        e.preventDefault();
        if (!valid) return;
        const params = template === 'no_spend_days' ? { target_days: days }
          : template === 'category_cap' ? { category, cap_minor: Number(money) } : { target_minor: Number(money) };
        await start.mutateAsync([{ template, params, startsOn: period.from, endsOn: period.to }]);
        setAmount('');
        onOpenChange(false);
      }}>
        <FormError message={start.error ? errorMessage(start.error) : null} />
        <div role="radiogroup" aria-label="Challenge" className="space-y-2">
          {TEMPLATES.map((t) => (
            <button key={t.key} type="button" role="radio" aria-checked={template === t.key} onClick={() => setTemplate(t.key)}
              className={cn('flex w-full items-start gap-3 rounded-control border p-3 text-left transition-colors',
                template === t.key ? 'border-accent bg-accent-soft/50' : 'border-border hover:bg-surface-2')}>
              <t.icon className={cn('mt-0.5 size-5 shrink-0', template === t.key ? 'text-accent' : 'text-ink-muted')} aria-hidden />
              <span><span className="block text-sm font-semibold">{t.title}</span><span className="block text-xs text-ink-muted">{t.body}</span></span>
            </button>
          ))}
        </div>
        <fieldset>
          <legend className="mb-2 text-sm font-medium">When</legend>
          <div role="radiogroup" className="grid grid-cols-2 gap-1 rounded-control bg-surface-2 p-1">
            {ps.map((p) => (
              <button key={p.key} type="button" role="radio" aria-checked={periodKey === p.key} onClick={() => setPeriodKey(p.key)}
                className={cn('h-9 rounded-[10px] text-sm font-semibold', periodKey === p.key ? 'bg-surface shadow-card' : 'text-ink-muted')}>
                {p.label}
              </button>
            ))}
          </div>
          <p className="mt-1.5 text-xs text-ink-muted">{fmt(period.from)} – {fmt(period.to)} · {length} day{length === 1 ? '' : 's'}</p>
        </fieldset>

        {template === 'no_spend_days' && (
          <Field label="How many no-spend days?" error={days > length ? `At most ${length} in this window` : undefined}>
            {(p) => <Input {...p} type="number" inputMode="numeric" min={1} max={length} value={days} onChange={(e) => setDays(Number(e.target.value) || 0)} className="tabular" />}
          </Field>
        )}
        {template === 'category_cap' && (
          <>
            <div className="flex flex-wrap gap-2">
              {Object.entries(CATEGORY_META).map(([key, m]) => (
                <button key={key} type="button" aria-pressed={category === key} onClick={() => setCategory(key)}
                  className={cn('flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-medium',
                    category === key ? 'border-accent bg-accent-soft text-accent' : 'border-border text-ink-muted hover:bg-surface-2')}>
                  <m.icon className="size-4" aria-hidden /> {m.label}
                </button>
              ))}
            </div>
            <Field label={`Keep ${CATEGORY_META[category]?.label ?? category} under`}>
              {(p) => <Input {...p} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="₹2,000" className="tabular" />}
            </Field>
          </>
        )}
        {template === 'save_amount' && (
          <Field label="Save how much into goals?">
            {(p) => <Input {...p} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="₹1,000" className="tabular" />}
          </Field>
        )}
        <Button type="submit" block loading={start.isPending} disabled={!valid}>Start</Button>
      </form>
    </Sheet>
  );
}
