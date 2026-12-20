import type { IntentRow } from '@settlekar/api';
import { formatMinor } from '@settlekar/money';
import { Tags } from 'lucide-react';
import { useMemo } from 'react';
import { Link } from 'react-router';
import { Card, CardHeader } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/misc';
import { Money } from '@/components/ui/money';
import { useRead } from '@/lib/data';

const LABEL: Record<IntentRow['tag'], string> = {
  necessary: 'Needed',
  planned: 'Planned',
  unplanned: 'Unplanned',
  impulse: 'Impulse',
  untagged: 'Not tagged',
};

/**
 * Personal spending by the optional "Was it…" tag, this month vs last. Informative, never a
 * verdict: no red, no "bad", just the numbers and how they moved. Shared bills aren't tagged,
 * so they're not part of this card.
 */
export function IntentCard() {
  const range = useMemo(() => {
    const now = new Date();
    return { p_from: new Date(now.getFullYear(), now.getMonth(), 1).toISOString(), p_to: new Date(now.getFullYear(), now.getMonth() + 1, 1).toISOString() };
  }, []);
  const q = useRead('api_intent_breakdown', range);
  const rows = q.data ?? [];
  const total = rows.reduce((a, r) => a + r.amount_minor, 0n);
  const tagged = rows.filter((r) => r.tag !== 'untagged').reduce((a, r) => a + r.amount_minor, 0n);

  return (
    <Card className="mt-4">
      <CardHeader title="Was it needed? (this month)" />
      {total === 0n ? (
        <EmptyState icon={Tags} title="No tagged spending yet" className="py-6"
          body={<>When you add a personal expense, you can tag it Needed, Planned, Unplanned or Impulse. <Link to="/money/add?type=expense" className="font-semibold text-accent hover:underline">Add one</Link></>} />
      ) : (
        <>
          <ul className="space-y-3 p-4" aria-label="Personal spending by intent">
            {rows.filter((r) => r.amount_minor > 0n || r.previous_minor > 0n).map((r) => {
              const pct = total > 0n ? Number((r.amount_minor * 1000n) / total) / 10 : 0;
              const diff = r.amount_minor - r.previous_minor;
              return (
                <li key={r.tag}>
                  <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
                    <span className="font-medium">{LABEL[r.tag]} <span className="text-xs text-ink-faint">· {r.count} {r.count === 1 ? 'spend' : 'spends'}</span></span>
                    <span className="text-ink-muted tabular"><Money minor={r.amount_minor} className="font-semibold text-ink" /> · {pct}%</span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-surface-2" aria-hidden>
                    <div className="h-full rounded-full bg-chart-1" style={{ width: `${pct}%` }} />
                  </div>
                  {r.previous_minor > 0n && (
                    <p className="mt-1 text-xs text-ink-faint tabular">
                      {diff === 0n ? 'Same as last month' : `${formatMinor(diff < 0n ? -diff : diff)} ${diff < 0n ? 'less' : 'more'} than last month`}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
          {tagged < total && (
            <p className="border-t border-border px-4 py-3 text-xs text-ink-muted">
              Tagging is optional. The more you tag, the clearer this picture gets.
            </p>
          )}
        </>
      )}
    </Card>
  );
}
