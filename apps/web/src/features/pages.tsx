import { Compass, Construction, PiggyBank, Target, Wallet } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { EmptyState, PageHeader } from '@/components/ui/misc';
import { Money } from '@/components/ui/money';
import { useRead } from '@/lib/data';

// Module home screens. My Money's personal side and Goals arrive in Phase 4.

export function MoneyHome() {
  // Receivable and payable are gross across spaces: they're owed by different people.
  const spaces = useRead('api_my_spaces', {}).data ?? [];
  const owed = spaces.reduce((a, x) => a + (x.my_balance_minor > 0n ? x.my_balance_minor : 0n), 0n);
  const owe = spaces.reduce((a, x) => a + (x.my_balance_minor < 0n ? -x.my_balance_minor : 0n), 0n);
  return (
    <>
      <PageHeader title="My Money" subtitle="What you have, what you’re owed, and where it went." />
      <Card className="overflow-hidden">
        <div className="bg-gradient-to-br from-accent to-[color-mix(in_oklab,var(--accent),black_25%)] p-5 text-accent-ink">
          <p className="text-sm font-medium opacity-85">Tracked balance</p>
          <Money minor={0n} className="mt-1 block text-4xl font-extrabold tracking-tight" />
          <p className="mt-2 text-sm opacity-85">Based only on what you record here.</p>
        </div>
        <CardBody className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-ink-muted">Start with how much you have right now.</p>
          <Button asChild variant="soft" size="sm">
            <Link to="/money/add?type=opening_balance">Set opening balance</Link>
          </Button>
        </CardBody>
      </Card>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <StatCard title="You’re owed" tone="owed" minor={owed} />
        <StatCard title="You owe" tone="owe" minor={owe} />
      </div>
      <Card className="mt-4">
        <CardHeader title="Recent activity" />
        <EmptyState icon={Wallet} title="Nothing recorded yet" body="Your income, spending and shared bills will show up here." />
      </Card>
    </>
  );
}

function StatCard({ title, tone, minor }: { title: string; tone: 'owed' | 'owe'; minor: bigint }) {
  return (
    <Card>
      <CardBody>
        <p className="text-sm font-medium text-ink-muted">{title}</p>
        <Money minor={minor} className={tone === 'owed' ? 'mt-1 block text-2xl font-bold text-owed' : 'mt-1 block text-2xl font-bold text-owe'} />
        <p className="mt-1 text-xs text-ink-faint">Across all your spaces</p>
      </CardBody>
    </Card>
  );
}

export function GoalsHome() {
  return (
    <>
      <PageHeader title="Goals" subtitle="Save for the things that matter to you." />
      <Card>
        <EmptyState
          icon={Target}
          title="Set your first goal"
          body="A bike, a trip, a new phone. Add a target and watch it fill up as you put money aside."
          action={
            <Button asChild>
              <Link to="/goals/new"><PiggyBank className="size-4" aria-hidden /> Create a goal</Link>
            </Button>
          }
        />
      </Card>
    </>
  );
}

/** Placeholder for screens scheduled in a later phase, so every planned route already resolves. */
export function ComingSoon({ title, phase, children }: { title: string; phase: string; children?: ReactNode }) {
  return (
    <>
      <PageHeader title={title} />
      <Card>
        <EmptyState
          icon={Construction}
          title="Coming soon"
          body={<>This screen arrives in {phase}.{children}</>}
          action={<Button asChild variant="secondary"><Link to="/">Back home</Link></Button>}
        />
      </Card>
    </>
  );
}

export function NotFound() {
  return (
    <div className="flex min-h-dvh items-center justify-center px-5">
      <EmptyState
        icon={Compass}
        title="Page not found"
        body="That link doesn’t go anywhere. It may be old, or mistyped."
        action={<Button asChild><Link to="/">Go home</Link></Button>}
      />
    </div>
  );
}
