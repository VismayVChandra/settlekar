import { ArrowDownToLine, Hourglass, PiggyBank, Receipt, Users, type LucideIcon } from 'lucide-react';
import { useNavigate } from 'react-router';
import { Sheet } from '@/components/ui/sheet';

const ACTIONS: { label: string; hint: string; icon: LucideIcon; to: string }[] = [
  { label: 'Shared expense', hint: 'Split a bill in a space', icon: Users, to: '/spaces' },
  { label: 'Personal expense', hint: 'Something only you paid for', icon: Receipt, to: '/money/add?type=expense' },
  { label: 'Income', hint: 'Allowance, salary, a gift', icon: ArrowDownToLine, to: '/money/add?type=income' },
  { label: 'Save to a goal', hint: 'Put money aside', icon: PiggyBank, to: '/goals' },
  { label: 'Before you spend', hint: 'A quick pause before a buy', icon: Hourglass, to: '/goals/spend-with-purpose' },
];

/** The centre "+" button. Context-aware choice comes in Phase 3 once spaces have data. */
export function QuickAddSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const navigate = useNavigate();
  return (
    <Sheet open={open} onOpenChange={onOpenChange} title="Add" description="What would you like to record?">
      <div className="grid grid-cols-2 gap-3">
        {ACTIONS.map(({ label, hint, icon: Icon, to }) => (
          <button
            key={label}
            onClick={() => {
              onOpenChange(false);
              navigate(to);
            }}
            className="flex flex-col items-start gap-3 rounded-card border border-border bg-bg p-4 text-left transition-colors hover:border-accent/40 hover:bg-accent-soft/40"
          >
            <span className="flex size-10 items-center justify-center rounded-xl bg-accent-soft text-accent">
              <Icon className="size-5" aria-hidden />
            </span>
            <span>
              <span className="block font-semibold text-ink">{label}</span>
              <span className="mt-0.5 block text-xs text-ink-muted">{hint}</span>
            </span>
          </button>
        ))}
      </div>
    </Sheet>
  );
}
