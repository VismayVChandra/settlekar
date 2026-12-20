import { formatMinor } from '@settlekar/money';
import { ArrowLeft, BarChart3 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { BarChart, type Bar } from '@/components/ui/bar-chart';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { Money } from '@/components/ui/money';
import { cn } from '@/lib/cn';
import { useRead } from '@/lib/data';
import { IntentCard } from './intent-card';

const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;
const RANGES = [3, 6, 12] as const;

/** Spending per month: one series, so one validated colour and no legend. Income rides along in
 *  the tooltip and the table view rather than as a second bar, keeping a single clear question. */
export function AnalyticsPage() {
  const [months, setMonths] = useState<(typeof RANGES)[number]>(6);
  const q = useRead('api_money_monthly', { p_months: months, p_tz: TZ });

  const bars = useMemo<Bar[]>(() => (q.data ?? []).map((m) => {
    const d = new Date(`${m.month}-01T00:00:00`);
    return {
      key: m.month,
      label: d.toLocaleDateString('en-IN', { month: 'short' }),
      title: d.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' }),
      value: m.spending_minor,
      detail: `Income ${formatMinor(m.income_minor)}`,
    };
  }), [q.data]);

  const total = bars.reduce((a, b) => a + b.value, 0n);
  const average = bars.length ? total / BigInt(bars.length) : 0n;
  const busiest = bars.reduce<Bar | null>((a, b) => (!a || b.value > a.value ? b : a), null);

  return (
    <>
      <Link to="/money" className="mb-3 inline-flex items-center gap-1 text-sm font-medium text-ink-muted hover:text-ink"><ArrowLeft className="size-4" aria-hidden /> My Money</Link>
      <PageHeader title="Trends" subtitle="Your spending: your own spends plus your share of group bills." />

      {/* filters sit in one row above the chart */}
      <div role="radiogroup" aria-label="Range" className="mb-4 inline-grid grid-cols-3 gap-1 rounded-control bg-surface-2 p-1">
        {RANGES.map((r) => (
          <button key={r} type="button" role="radio" aria-checked={months === r} onClick={() => setMonths(r)}
            className={cn('h-9 rounded-[10px] px-4 text-sm font-semibold', months === r ? 'bg-surface shadow-card' : 'text-ink-muted')}>
            {r} months
          </button>
        ))}
      </div>

      {q.isPending ? (
        <Skeleton className="h-64 rounded-card" />
      ) : total === 0n ? (
        <Card><EmptyState icon={BarChart3} title="Not enough to show yet" body="Once you’ve recorded some spending, your monthly trend appears here." /></Card>
      ) : (
        <>
          <div className="mb-4 grid grid-cols-2 gap-4">
            <Card><CardBody><p className="text-sm text-ink-muted">Average per month</p><Money minor={average} className="mt-1 block text-2xl font-bold" /></CardBody></Card>
            <Card><CardBody><p className="text-sm text-ink-muted">Biggest month</p><p className="mt-1 text-2xl font-bold">{busiest?.label}</p><p className="text-xs text-ink-faint tabular">{busiest ? formatMinor(busiest.value) : ''}</p></CardBody></Card>
          </div>
          <Card>
            <CardHeader title="Spending per month" />
            <CardBody className="pt-2">
              <BarChart bars={bars} ariaLabel={`Spending per month over the last ${months} months`}
                reference={average > 0n ? { value: average, label: `average ${formatMinor(average)}` } : undefined} />
            </CardBody>
          </Card>
        </>
      )}
      <IntentCard />
    </>
  );
}
