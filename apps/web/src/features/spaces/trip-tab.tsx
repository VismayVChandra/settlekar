import { formatMinor, parseAmount } from '@settlekar/money';
import { AlertTriangle, CalendarDays, MapPin, Pencil } from 'lucide-react';
import { useMemo, useState } from 'react';
import { BarChart, type Bar } from '@/components/ui/bar-chart';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/field';
import { Avatar, EmptyState, Skeleton } from '@/components/ui/misc';
import { Money } from '@/components/ui/money';
import { Sheet } from '@/components/ui/sheet';
import { FormError } from '@/features/auth/auth-pages';
import { errorMessage, useCommand, useRead } from '@/lib/data';
import { CATEGORY_META, minorToInput } from '@/lib/format';
import { useSpace } from './space-context';

const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;
const dayMs = 86_400_000;
const parseDay = (d: string) => new Date(`${d}T00:00:00`);
const fmtDay = (d: string, opts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' }) => parseDay(d).toLocaleDateString('en-IN', opts);

export function TripTab() {
  const { detail, nameOf, memberById, isAdmin, canWrite } = useSpace();
  const q = useRead('api_trip_summary', { p_space: detail.space.id, p_tz: TZ });
  const [edit, setEdit] = useState(false);
  const s = q.data;

  const days = useMemo(() => {
    if (!s) return [];
    const byDay = new Map(s.by_day.map((d) => [d.day, d.amount_minor]));
    const start = s.trip?.start_date ?? s.by_day[0]?.day;
    const end = s.trip?.end_date ?? s.by_day[s.by_day.length - 1]?.day;
    if (!start || !end) return [];
    // Every trip day gets a bar (zero days included), plus any spending outside the dates.
    const keys = new Set<string>(s.by_day.map((d) => d.day));
    for (let t = parseDay(start).getTime(); t <= parseDay(end).getTime(); t += dayMs) keys.add(new Date(t).toLocaleDateString('en-CA'));
    return [...keys].sort().map<Bar>((day, i) => ({
      key: day,
      label: String(parseDay(day).getDate()),
      title: `${fmtDay(day, { weekday: 'short', day: 'numeric', month: 'short' })}${s.trip?.start_date ? ` · day ${i + 1}` : ''}`,
      value: byDay.get(day) ?? 0n,
    }));
  }, [s]);

  if (q.isPending) return <Skeleton className="h-64 rounded-card" />;
  if (!s) return null;
  const t = s.trip;
  const budget = t?.budget_minor ?? null;
  const tripDays = t?.start_date && t?.end_date ? Math.round((parseDay(t.end_date).getTime() - parseDay(t.start_date).getTime()) / dayMs) + 1 : null;
  const pct = budget && budget > 0n ? Number((s.total_minor * 1000n) / budget) / 10 : null;
  const over = budget !== null && s.total_minor > budget;
  const dailyBudget = budget && tripDays ? budget / BigInt(tripDays) : null;

  return (
    <div className="space-y-4">
      <Card>
        <CardBody>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <p className="flex items-center gap-1.5 font-semibold"><MapPin className="size-4 text-ink-muted" aria-hidden /> {t?.destination || 'No destination yet'}</p>
              <p className="flex items-center gap-1.5 text-sm text-ink-muted">
                <CalendarDays className="size-4" aria-hidden />
                {t?.start_date && t?.end_date ? `${fmtDay(t.start_date)} – ${fmtDay(t.end_date, { day: 'numeric', month: 'short', year: 'numeric' })} · ${tripDays} days` : 'Dates not set'}
              </p>
            </div>
            {isAdmin && canWrite && <Button size="sm" variant="ghost" onClick={() => setEdit(true)}><Pencil className="size-4" aria-hidden /> Edit</Button>}
          </div>

          <div className="mt-5">
            <p className="text-sm text-ink-muted">Spent so far</p>
            <p className="flex flex-wrap items-baseline gap-2">
              <Money minor={s.total_minor} className="text-3xl font-extrabold tracking-tight" />
              {budget !== null && <span className="text-sm text-ink-muted">of <Money minor={budget} /> budget</span>}
            </p>
            {pct !== null && (
              <>
                <div className="mt-3 h-2.5 overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, Math.round(pct))} aria-label="Budget used">
                  <div className={over ? 'h-full rounded-full bg-owe' : 'h-full rounded-full bg-chart-1'} style={{ width: `${Math.min(100, pct)}%` }} />
                </div>
                <p className={over ? 'mt-2 flex items-center gap-1.5 text-sm font-medium text-owe' : 'mt-2 text-sm text-ink-muted'}>
                  {over ? <><AlertTriangle className="size-4" aria-hidden /> {formatMinor(s.total_minor - budget!)} over budget ({pct}%)</>
                    : <>{pct}% used · {formatMinor(budget! - s.total_minor)} left{dailyBudget ? ` · about ${formatMinor(dailyBudget)} a day` : ''}</>}
                </p>
              </>
            )}
            {budget === null && isAdmin && canWrite && (
              <Button size="sm" variant="soft" className="mt-3" onClick={() => setEdit(true)}>Set a budget</Button>
            )}
          </div>
        </CardBody>
      </Card>

      {s.expense_count === 0 ? (
        <Card><EmptyState icon={CalendarDays} title="No spending yet" body="As the group adds expenses, you’ll see the daily spend and where the money went." /></Card>
      ) : (
        <>
          {days.length > 1 && (
            <Card>
              <CardHeader title="Spend per day" />
              <CardBody className="pt-2">
                <BarChart bars={days} ariaLabel="Group spending per day of the trip"
                  reference={dailyBudget ? { value: dailyBudget, label: `daily budget ${formatMinor(dailyBudget)}` } : undefined} />
              </CardBody>
            </Card>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <Card>
              <CardHeader title="By category" />
              <ul className="space-y-3 p-4">
                {s.by_category.map((c) => {
                  const meta = CATEGORY_META[c.key];
                  const share = s.total_minor > 0n ? Number((c.amount_minor * 1000n) / s.total_minor) / 10 : 0;
                  return (
                    <li key={c.key}>
                      <div className="mb-1 flex items-center justify-between text-sm">
                        <span className="flex items-center gap-2 font-medium">{meta && <meta.icon className="size-4 text-ink-muted" aria-hidden />} {meta?.label ?? c.key}</span>
                        <span className="text-ink-muted tabular"><Money minor={c.amount_minor} className="font-semibold text-ink" /> · {share}%</span>
                      </div>
                      <div className="h-2 overflow-hidden rounded-full bg-surface-2" aria-hidden>
                        <div className="h-full rounded-full bg-chart-1" style={{ width: `${share}%` }} />
                      </div>
                    </li>
                  );
                })}
              </ul>
            </Card>

            <Card>
              <CardHeader title="Per person" />
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-xs text-ink-muted">
                    <th scope="col" className="px-4 py-2 text-left font-semibold">Who</th>
                    <th scope="col" className="px-2 py-2 text-right font-semibold">Their share</th>
                    <th scope="col" className="px-4 py-2 text-right font-semibold">Paid</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {s.by_member.map((m) => (
                    <tr key={m.member_id}>
                      <th scope="row" className="px-4 py-2.5 text-left font-medium">
                        <span className="flex items-center gap-2"><Avatar name={memberById.get(m.member_id)?.display_name ?? '?'} size="sm" /> {nameOf(m.member_id)}</span>
                      </th>
                      <td className="px-2 py-2.5 text-right font-semibold tabular">{formatMinor(m.share_minor)}</td>
                      <td className="px-4 py-2.5 text-right text-ink-muted tabular">{formatMinor(m.paid_minor)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          </div>
        </>
      )}

      <EditTripSheet open={edit} onOpenChange={setEdit} trip={t} />
    </div>
  );
}

function EditTripSheet({ open, onOpenChange, trip }: { open: boolean; onOpenChange: (o: boolean) => void; trip: { destination: string | null; start_date: string | null; end_date: string | null; budget_minor: bigint | null } | null }) {
  const { detail } = useSpace();
  const update = useCommand('updateSpace');
  const [destination, setDestination] = useState(trip?.destination ?? '');
  const [start, setStart] = useState(trip?.start_date ?? '');
  const [end, setEnd] = useState(trip?.end_date ?? '');
  const [budget, setBudget] = useState(trip?.budget_minor ? minorToInput(trip.budget_minor) : '');
  const parsed = parseAmount(budget);
  const badDates = !!start && !!end && end < start;

  return (
    <Sheet open={open} onOpenChange={onOpenChange} title="Trip details">
      <form className="space-y-4" onSubmit={async (e) => {
        e.preventDefault();
        if (badDates || (budget && !parsed.ok)) return;
        await update.mutateAsync({
          spaceId: detail.space.id,
          trip: {
            destination: destination.trim(),
            ...(start ? { startDate: start } : {}),
            ...(end ? { endDate: end } : {}),
            ...(budget && parsed.ok ? { budget: parsed.value.toString() } : {}),
          },
        });
        onOpenChange(false);
      }}>
        <FormError message={update.error ? errorMessage(update.error) : null} />
        <Field label="Where to?">{(p) => <Input {...p} value={destination} onChange={(e) => setDestination(e.target.value)} placeholder="Goa" />}</Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="From">{(p) => <Input {...p} type="date" value={start} onChange={(e) => setStart(e.target.value)} />}</Field>
          <Field label="To" error={badDates ? 'Ends before it starts' : undefined}>{(p) => <Input {...p} type="date" min={start || undefined} value={end} onChange={(e) => setEnd(e.target.value)} />}</Field>
        </div>
        <Field label="Group budget (optional)" error={budget && !parsed.ok ? 'Enter an amount like 20000' : undefined}>
          {(p) => <Input {...p} inputMode="decimal" value={budget} onChange={(e) => setBudget(e.target.value)} placeholder="₹20,000" className="tabular" />}
        </Field>
        <Button type="submit" block loading={update.isPending} disabled={badDates}>Save</Button>
      </form>
    </Sheet>
  );
}
