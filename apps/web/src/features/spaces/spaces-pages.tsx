import { zodResolver } from '@hookform/resolvers/zod';
import type { SpaceType } from '@settlekar/api';
import { ChevronRight, KeyRound, Plus, Users, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useNavigate, useParams } from 'react-router';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Card, CardBody } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/field';
import { EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';
import { Balance } from '@/components/ui/money';
import { FormError } from '@/features/auth/auth-pages';
import { parseAmount } from '@settlekar/money';
import { cn } from '@/lib/cn';
import { errorMessage, useCommand, useRead } from '@/lib/data';
import { formatWhen, SPACE_TYPE_META } from '@/lib/format';

export function SpacesHome() {
  const spaces = useRead('api_my_spaces', {});
  const list = spaces.data ?? [];
  const active = list.filter((s) => s.my_status === 'active');
  const past = list.filter((s) => s.my_status !== 'active');

  return (
    <>
      <PageHeader
        title="Shared Spaces"
        subtitle="Trips, flats, hostels, outings: one place per group."
        action={
          <div className="hidden gap-2 sm:flex">
            <Button asChild variant="secondary" size="sm"><Link to="/join"><KeyRound className="size-4" aria-hidden /> Join</Link></Button>
            <Button asChild size="sm"><Link to="/spaces/new"><Plus className="size-4" aria-hidden /> New space</Link></Button>
          </div>
        }
      />
      {spaces.isPending ? (
        <div className="space-y-3">{[0, 1].map((i) => <Skeleton key={i} className="h-20 rounded-card" />)}</div>
      ) : spaces.isError ? (
        <Card><CardBody><FormError message={errorMessage(spaces.error)} /></CardBody></Card>
      ) : list.length === 0 ? (
        <Card>
          <EmptyState
            icon={Users}
            title="No spaces yet"
            body="Create a space for your friends or your next trip, then invite them with a code or a link. Friends without an account can be added by name."
            action={
              <div className="flex flex-wrap justify-center gap-2">
                <Button asChild><Link to="/spaces/new"><Plus className="size-4" aria-hidden /> Create a space</Link></Button>
                <Button asChild variant="secondary"><Link to="/join"><KeyRound className="size-4" aria-hidden /> I have a code</Link></Button>
              </div>
            }
          />
        </Card>
      ) : (
        <>
          <div className="space-y-3">
            {active.map((s) => <SpaceRow key={s.id} s={s} />)}
          </div>
          <div className="mt-4 flex gap-2 sm:hidden">
            <Button asChild variant="secondary" block><Link to="/join"><KeyRound className="size-4" aria-hidden /> Join</Link></Button>
            <Button asChild block><Link to="/spaces/new"><Plus className="size-4" aria-hidden /> New space</Link></Button>
          </div>
          {past.length > 0 && (
            <>
              <h2 className="mb-2 mt-8 text-sm font-semibold text-ink-muted">Spaces you left</h2>
              <div className="space-y-3 opacity-75">{past.map((s) => <SpaceRow key={s.id} s={s} />)}</div>
            </>
          )}
        </>
      )}
    </>
  );
}

function SpaceRow({ s }: { s: NonNullable<ReturnType<typeof useRead<'api_my_spaces'>>['data']>[number] }) {
  const meta = SPACE_TYPE_META[s.type];
  return (
    <Link to={`/spaces/${s.id}`} className="block">
      <Card className="flex items-center gap-4 p-4 transition-colors hover:border-accent/40">
        <span className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-accent-soft text-accent">
          <meta.icon className="size-6" aria-hidden />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-semibold">{s.name}</span>
          <span className="block text-xs text-ink-muted">
            {meta.label} · {s.member_count} {s.member_count === 1 ? 'person' : 'people'} · {formatWhen(s.last_activity_at, false)}
          </span>
        </span>
        <Balance minor={s.my_balance_minor} currency={s.currency} size="sm" className="hidden flex-col items-end gap-0 sm:flex" />
        <ChevronRight className="size-5 text-ink-faint" aria-hidden />
      </Card>
    </Link>
  );
}

// ---------------------------------------------------------------------------------------------

const TYPES: SpaceType[] = ['friends', 'trip', 'outing', 'hostel', 'project', 'custom'];
const newSpaceSchema = z.object({ name: z.string().trim().min(1, 'Give the space a name').max(80) });

export function NewSpacePage() {
  const navigate = useNavigate();
  const create = useCommand('createSpace');
  const [type, setType] = useState<SpaceType>('friends');
  const [people, setPeople] = useState<string[]>([]);
  const [person, setPerson] = useState('');
  const [trip, setTrip] = useState({ destination: '', start: '', end: '', budget: '' });
  const budget = parseAmount(trip.budget);
  const badDates = !!trip.start && !!trip.end && trip.end < trip.start;
  const form = useForm({ resolver: zodResolver(newSpaceSchema), defaultValues: { name: '' } });

  const addPerson = () => {
    const n = person.trim();
    if (n && !people.includes(n) && people.length < 30) setPeople([...people, n]);
    setPerson('');
  };

  const onSubmit = form.handleSubmit(async (v) => {
    if (type === 'trip' && (badDates || (trip.budget && !budget.ok))) return;
    const tripInput = type === 'trip'
      ? { trip: {
          ...(trip.destination.trim() ? { destination: trip.destination.trim() } : {}),
          ...(trip.start ? { startDate: trip.start } : {}),
          ...(trip.end ? { endDate: trip.end } : {}),
          ...(trip.budget && budget.ok ? { budget: budget.value.toString() } : {}),
        } }
      : {};
    const id = (await create.mutateAsync({ type, name: v.name, placeholders: people, ...tripInput })) as string;
    navigate(`/spaces/${id}`, { replace: true });
  });

  return (
    <>
      <PageHeader title="New space" subtitle="You can invite people and add more names later." />
      <Card>
        <CardBody>
          <form onSubmit={onSubmit} className="space-y-6" noValidate>
            <FormError message={create.error ? errorMessage(create.error) : null} />
            <fieldset>
              <legend className="mb-2 text-sm font-medium">What’s it for?</legend>
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                {TYPES.map((t) => {
                  const m = SPACE_TYPE_META[t];
                  return (
                    <button
                      type="button"
                      key={t}
                      aria-pressed={type === t}
                      onClick={() => setType(t)}
                      className={cn(
                        'flex flex-col items-center gap-1.5 rounded-control border px-2 py-3 text-xs font-semibold transition-colors',
                        type === t ? 'border-accent bg-accent-soft text-accent' : 'border-border text-ink-muted hover:bg-surface-2',
                      )}
                    >
                      <m.icon className="size-5" aria-hidden /> {m.label}
                    </button>
                  );
                })}
              </div>
            </fieldset>
            <Field label="Name" error={form.formState.errors.name?.message}>
              {(p) => <Input placeholder={type === 'trip' ? 'Goa, Jan 2027' : 'Hostel gang'} {...p} {...form.register('name')} />}
            </Field>
            {type === 'trip' && (
              <div className="space-y-4 rounded-card bg-surface-2/60 p-4">
                <Field label="Where to?">{(p) => <Input {...p} value={trip.destination} onChange={(e) => setTrip({ ...trip, destination: e.target.value })} placeholder="Goa" />}</Field>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="From">{(p) => <Input {...p} type="date" value={trip.start} onChange={(e) => setTrip({ ...trip, start: e.target.value })} />}</Field>
                  <Field label="To" error={badDates ? 'Ends before it starts' : undefined}>{(p) => <Input {...p} type="date" min={trip.start || undefined} value={trip.end} onChange={(e) => setTrip({ ...trip, end: e.target.value })} />}</Field>
                </div>
                <Field label="Group budget (optional)" hint="See how much of it you’ve used as you go." error={trip.budget && !budget.ok ? 'Enter an amount like 20000' : undefined}>
                  {(p) => <Input {...p} inputMode="decimal" value={trip.budget} onChange={(e) => setTrip({ ...trip, budget: e.target.value })} placeholder="₹20,000" className="tabular" />}
                </Field>
              </div>
            )}
            <div>
              <Field label="Add friends by name (optional)" hint="For friends without an account yet. They can claim their name later with an invite.">
                {(p) => (
                  <div className="flex gap-2">
                    <Input
                      {...p}
                      value={person}
                      placeholder="e.g. Arjun"
                      onChange={(e) => setPerson(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          addPerson();
                        }
                      }}
                    />
                    <Button type="button" variant="secondary" onClick={addPerson} disabled={!person.trim()}>Add</Button>
                  </div>
                )}
              </Field>
              {people.length > 0 && (
                <ul className="mt-3 flex flex-wrap gap-2">
                  {people.map((p) => (
                    <li key={p} className="flex items-center gap-1 rounded-full bg-surface-2 py-1 pl-3 pr-1 text-sm">
                      {p}
                      <button type="button" aria-label={`Remove ${p}`} onClick={() => setPeople(people.filter((x) => x !== p))} className="rounded-full p-1 text-ink-muted hover:bg-border">
                        <X className="size-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <Button type="submit" block size="lg" loading={create.isPending}>Create space</Button>
          </form>
        </CardBody>
      </Card>
    </>
  );
}

// ---------------------------------------------------------------------------------------------

/** /join (type a code) and /join/:token (from a link). */
export function JoinPage() {
  const { token } = useParams();
  const navigate = useNavigate();
  const join = useCommand('joinSpace');
  const [code, setCode] = useState('');
  const tried = useRef(false);

  const submit = async (secret: string) => {
    const id = (await join.mutateAsync({ secret }).catch(() => null)) as string | null;
    if (id) navigate(`/spaces/${id}`, { replace: true });
  };

  useEffect(() => {
    if (token && !tried.current) {
      tried.current = true;
      void submit(token);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  return (
    <>
      <PageHeader title="Join a space" subtitle="Enter the 8-character code a friend shared with you." />
      <Card>
        <CardBody>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void submit(code);
            }}
            className="space-y-4"
          >
            <FormError message={join.error ? errorMessage(join.error) : null} />
            <Field label="Invite code">
              {(p) => (
                <Input
                  {...p}
                  value={code}
                  onChange={(e) => setCode(e.target.value.toUpperCase())}
                  placeholder="ABCD-EFGH"
                  autoCapitalize="characters"
                  autoComplete="off"
                  spellCheck={false}
                  className="text-center font-mono text-xl tracking-[0.2em]"
                  maxLength={12}
                />
              )}
            </Field>
            <Button type="submit" block size="lg" loading={join.isPending} disabled={code.replace(/[^A-Za-z0-9]/g, '').length < 8}>
              Join
            </Button>
          </form>
        </CardBody>
      </Card>
    </>
  );
}
