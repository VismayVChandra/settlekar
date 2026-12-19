import { Flag, Pencil, Plus, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/field';
import { Avatar, Badge, EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { Balance, Money } from '@/components/ui/money';
import { Sheet } from '@/components/ui/sheet';

/**
 * Development-only gallery of the design system (route /dev/ui). Uses SAMPLE data so the
 * components can be reviewed before real data exists. Not shipped in production builds.
 */
export function UiGallery() {
  const [sheet, setSheet] = useState(false);
  return (
    <>
      <PageHeader title="Design system" subtitle="Sample data: for reviewing components only." />

      <Section title="Buttons">
        <div className="flex flex-wrap gap-2">
          <Button><Plus className="size-4" aria-hidden /> Primary</Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="soft">Soft</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="danger">Delete</Button>
          <Button loading>Saving</Button>
          <Button disabled>Disabled</Button>
        </div>
      </Section>

      <Section title="Money and balances">
        <div className="space-y-3">
          <div className="flex flex-wrap gap-6">
            <Money minor={10000000n} className="text-2xl font-bold" />
            <Money minor={12345678n} className="text-2xl font-bold" />
            <Money minor={5n} className="text-2xl font-bold" />
          </div>
          <div className="flex flex-wrap gap-6">
            <Balance minor={30000n} />
            <Balance minor={-20000n} />
            <Balance minor={0n} />
          </div>
          <Balance minor={1234500n} size="lg" />
        </div>
      </Section>

      <Section title="Expense card (ticket)">
        <TicketSample />
      </Section>

      <Section title="Badges and avatars">
        <div className="flex flex-wrap items-center gap-2">
          <Badge>Draft</Badge>
          <Badge tone="accent"><Sparkles className="size-3" aria-hidden /> New</Badge>
          <Badge tone="owed">Settled</Badge>
          <Badge tone="owe">Pending</Badge>
          <Badge tone="danger"><Flag className="size-3" aria-hidden /> Flagged</Badge>
        </div>
        <div className="mt-3 flex -space-x-2">
          {['Vismay', 'Friend A', 'Friend B', 'Friend C', 'Riya Shah'].map((n) => <Avatar key={n} name={n} />)}
        </div>
      </Section>

      <Section title="Form fields">
        <div className="max-w-sm space-y-4">
          <Field label="Title" hint="e.g. Lunch, Auto, Movie">{(p) => <Input placeholder="What was it?" {...p} />}</Field>
          <Field label="Amount" error="Enter an amount">{(p) => <Input inputMode="decimal" placeholder="₹0" className="tabular" {...p} />}</Field>
        </div>
      </Section>

      <Section title="Loading">
        <div className="space-y-3">
          <Skeleton className="h-5 w-40" />
          <Skeleton className="h-24 w-full rounded-card" />
        </div>
      </Section>

      <Section title="Sheet">
        <Button variant="secondary" onClick={() => setSheet(true)}>Open sheet</Button>
        <Sheet open={sheet} onOpenChange={setSheet} title="Before you spend ₹70…" description="This could move your Bike goal forward.">
          <div className="grid grid-cols-2 gap-2">
            <Button variant="secondary">Spend it</Button>
            <Button variant="soft">Redirect it</Button>
            <Button variant="soft">Redirect part</Button>
            <Button variant="ghost">Skip it</Button>
          </div>
        </Sheet>
      </Section>

      <Section title="Empty state">
        <EmptyState icon={Pencil} title="Nothing here yet" body="One clear sentence about what goes here." action={<Button>Do the thing</Button>} />
      </Section>
    </>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Card className="mb-4">
      <CardHeader title={title} />
      <CardBody>{children}</CardBody>
    </Card>
  );
}

/** The "ticket" expense card from the design direction, with sample data. */
function TicketSample() {
  return (
    <div className="relative max-w-md overflow-hidden rounded-card border border-border bg-surface">
      <div className="flex items-start justify-between gap-3 p-4">
        <div>
          <p className="font-semibold">Lunch at Meghana’s</p>
          <p className="mt-0.5 text-sm text-ink-muted">Vismay paid · Today, 1:30 pm</p>
        </div>
        <Money minor={80000n} className="text-lg font-bold" />
      </div>
      {/* perforation */}
      <div className="relative flex items-center" aria-hidden>
        <span className="-ml-2.5 size-5 rounded-full border border-border bg-bg" />
        <span className="mx-1 flex-1 border-t-2 border-dashed border-border" />
        <span className="-mr-2.5 size-5 rounded-full border border-border bg-bg" />
      </div>
      <div className="flex items-center justify-between gap-3 p-4">
        <div className="flex -space-x-2">
          {['Vismay', 'Friend A', 'Friend B', 'Friend C'].map((n) => <Avatar key={n} name={n} size="sm" />)}
        </div>
        <div className="flex items-center gap-2">
          <Badge tone="neutral">Edited</Badge>
          <Balance minor={60000n} size="sm" />
        </div>
      </div>
    </div>
  );
}
