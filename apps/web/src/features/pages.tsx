import { Compass, Construction } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState, PageHeader } from '@/components/ui/misc';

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
