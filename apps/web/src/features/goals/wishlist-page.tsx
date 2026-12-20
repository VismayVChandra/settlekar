import type { WishlistItem } from '@settlekar/api';
import { formatMinor, parseAmount } from '@settlekar/money';
import { ArrowLeft, Check, Clock, Gift, PiggyBank, Plus, ShoppingBag, X } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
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
import { CATEGORY_META, formatWhen, minorToInput } from '@/lib/format';

const COOLING = [
  { days: 1, label: '1 day' },
  { days: 3, label: '3 days' },
  { days: 7, label: '1 week' },
  { days: 30, label: '1 month' },
];

/** "3 days left" / "5 hours left": time until the cooling-off ends. */
function timeLeft(iso: string): string {
  const ms = new Date(iso).getTime() - Date.now();
  const hours = Math.ceil(ms / 3_600_000);
  if (hours <= 24) return `${Math.max(1, hours)} hour${hours === 1 ? '' : 's'} left`;
  const days = Math.ceil(ms / 86_400_000);
  return `${days} days left`;
}

/**
 * Wishlist with a cooling-off period. Wanting something is fine; the wait just makes sure it's
 * still wanted later. Nothing here is a judgement, and "buy" is never hidden.
 */
export function WishlistPage() {
  const q = useRead('api_wishlist', {});
  const [adding, setAdding] = useState(false);
  const [buying, setBuying] = useState<WishlistItem | null>(null);
  const items = q.data ?? [];
  const waiting = items.filter((i) => i.status === 'waiting');
  const done = items.filter((i) => i.status !== 'waiting');
  const droppedTotal = done.filter((i) => i.status === 'dropped').reduce((a, i) => a + (i.est_price_minor ?? 0n), 0n);

  return (
    <>
      <Link to="/goals" className="mb-3 inline-flex items-center gap-1 text-sm font-medium text-ink-muted hover:text-ink"><ArrowLeft className="size-4" aria-hidden /> Goals</Link>
      <PageHeader
        title="Wishlist"
        subtitle="Add something you want, let it sit for a bit, then decide."
        action={<Button size="sm" onClick={() => setAdding(true)}><Plus className="size-4" aria-hidden /> Add</Button>}
      />

      {q.isPending ? (
        <Skeleton className="h-32 rounded-card" />
      ) : waiting.length === 0 ? (
        <Card>
          <EmptyState icon={Gift} title="Nothing on your wishlist" body="Next time you’re about to buy something you don’t need today, add it here instead. If you still want it after the wait, go for it."
            action={<Button onClick={() => setAdding(true)}><Plus className="size-4" aria-hidden /> Add something</Button>} />
        </Card>
      ) : (
        <ul className="space-y-3">{waiting.map((i) => <li key={i.id}><WaitingItem item={i} onBuy={() => setBuying(i)} /></li>)}</ul>
      )}

      {done.length > 0 && (
        <Card className="mt-6">
          <CardHeader title="Decided" />
          {droppedTotal > 0n && <p className="px-4 pt-2 text-sm text-ink-muted">You let go of <Money minor={droppedTotal} className="font-semibold text-ink" /> worth of wants.</p>}
          <ul className="divide-y divide-border">
            {done.map((i) => (
              <li key={i.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
                <span className="min-w-0 truncate">{i.name} <span className="text-ink-faint">· {formatWhen(i.resolved_at!, false)}</span></span>
                {i.status === 'bought' && <Badge><ShoppingBag className="size-3" aria-hidden /> Bought</Badge>}
                {i.status === 'dropped' && <Badge><X className="size-3" aria-hidden /> Let go</Badge>}
                {i.status === 'moved_to_goal' && (
                  <Link to={`/goals/${i.goal_id}`}><Badge tone="accent"><PiggyBank className="size-3" aria-hidden /> Saving for it</Badge></Link>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}

      <AddSheet open={adding} onOpenChange={setAdding} />
      <BuySheet item={buying} onClose={() => setBuying(null)} />
    </>
  );
}

function WaitingItem({ item, onBuy }: { item: WishlistItem; onBuy: () => void }) {
  const navigate = useNavigate();
  const resolve = useWrite(backend.writes.resolveWishlist);
  const act = async (action: 'goal' | 'drop') => {
    const id = await resolve.mutateAsync([{ itemId: item.id, action, clientRequestId: crypto.randomUUID() }]);
    if (action === 'goal') navigate(`/goals/${id}`);
  };

  return (
    <Card className={cn(item.ready && 'border-accent/40')}>
      <CardBody>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="font-semibold">{item.name}</p>
            {item.description && <p className="text-sm text-ink-muted">{item.description}</p>}
            <p className={cn('mt-1 flex items-center gap-1.5 text-sm', item.ready ? 'font-semibold text-accent' : 'text-ink-muted')}>
              {item.ready ? <><Check className="size-4" aria-hidden /> Ready to decide</> : <><Clock className="size-4" aria-hidden /> {timeLeft(item.cooling_off_ends_at!)}</>}
            </p>
          </div>
          {item.est_price_minor !== null && <Money minor={item.est_price_minor} className="text-lg font-bold" />}
        </div>
        {item.ready ? (
          <div className="mt-4 grid grid-cols-3 gap-2">
            <Button size="sm" variant="secondary" onClick={onBuy}><ShoppingBag className="size-4" aria-hidden /> Buy it</Button>
            <Button size="sm" variant="soft" onClick={() => void act('goal')} disabled={item.est_price_minor === null} loading={resolve.isPending}
              title={item.est_price_minor === null ? 'Add a price to save for it' : undefined}>
              <PiggyBank className="size-4" aria-hidden /> Save for it
            </Button>
            <Button size="sm" variant="ghost" onClick={() => void act('drop')} loading={resolve.isPending}><X className="size-4" aria-hidden /> Let go</Button>
          </div>
        ) : (
          <div className="mt-3 flex gap-4 text-sm">
            <button type="button" onClick={onBuy} className="font-medium text-ink-muted hover:text-ink hover:underline">Buy anyway</button>
            <button type="button" onClick={() => void act('drop')} className="font-medium text-ink-muted hover:text-ink hover:underline">Let it go</button>
          </div>
        )}
        {resolve.error && <p className="mt-2 text-sm text-danger">{errorMessage(resolve.error)}</p>}
      </CardBody>
    </Card>
  );
}

function AddSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const add = useWrite(backend.writes.addWishlistItem);
  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  const [note, setNote] = useState('');
  const [days, setDays] = useState(7);
  const parsed = parseAmount(price);
  const priceOk = !price.trim() || (parsed.ok && parsed.value > 0n);

  return (
    <Sheet open={open} onOpenChange={onOpenChange} title="Add to wishlist" description="It’ll wait here. Decide once the cooling-off is over.">
      <form className="space-y-4" onSubmit={async (e) => {
        e.preventDefault();
        if (!name.trim() || !priceOk) return;
        await add.mutateAsync([{ name: name.trim(), estPrice: price.trim() && parsed.ok ? parsed.value : null, coolingDays: days, description: note.trim() || null }]);
        setName('');
        setPrice('');
        setNote('');
        onOpenChange(false);
      }}>
        <FormError message={add.error ? errorMessage(add.error) : null} />
        <Field label="What is it?">{(p) => <Input {...p} value={name} maxLength={120} onChange={(e) => setName(e.target.value)} placeholder="Wireless earbuds" autoFocus />}</Field>
        <Field label="Roughly how much? (optional)" error={priceOk ? undefined : 'Enter an amount like 2499'}>
          {(p) => <Input {...p} inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="₹2,499" className="tabular" />}
        </Field>
        <fieldset>
          <legend className="mb-2 text-sm font-medium">Wait for</legend>
          <div role="radiogroup" className="grid grid-cols-4 gap-1 rounded-control bg-surface-2 p-1">
            {COOLING.map((c) => (
              <button key={c.days} type="button" role="radio" aria-checked={days === c.days} onClick={() => setDays(c.days)}
                className={cn('h-9 rounded-[10px] text-sm font-semibold', days === c.days ? 'bg-surface shadow-card' : 'text-ink-muted')}>
                {c.label}
              </button>
            ))}
          </div>
        </fieldset>
        <Field label="Why do you want it? (optional)">{(p) => <Input {...p} value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="Mine broke last week" />}</Field>
        <Button type="submit" block loading={add.isPending} disabled={!name.trim() || !priceOk}>Add to wishlist</Button>
      </form>
    </Sheet>
  );
}

function BuySheet({ item, onClose }: { item: WishlistItem | null; onClose: () => void }) {
  const resolve = useWrite(backend.writes.resolveWishlist);
  const categories = useRead('api_personal_categories', {});
  const [key, setKey] = useState<WishlistItem | null>(null);
  const [price, setPrice] = useState('');
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  if (item !== key) {
    setKey(item);
    setPrice(item?.est_price_minor ? minorToInput(item.est_price_minor) : '');
    setCategoryId(null);
    setRequestId(crypto.randomUUID());
    resolve.reset();
  }
  const parsed = parseAmount(price);
  const value = parsed.ok && parsed.value > 0n ? parsed.value : null;
  const cats = (categories.data ?? []).filter((c) => c.kind === 'expense');

  return (
    <Sheet open={item !== null} onOpenChange={(o) => !o && onClose()} title={`Buy ${item?.name ?? ''}`}
      description={item && !item.ready ? `The cooling-off isn’t over yet (${timeLeft(item.cooling_off_ends_at!)}). That’s fine if you’re sure.` : 'Enjoy it. This records the purchase as a planned expense.'}>
      <form className="space-y-4" onSubmit={async (e) => {
        e.preventDefault();
        if (!item || value === null) return;
        await resolve.mutateAsync([{ itemId: item.id, action: 'buy', amount: value, categoryId, clientRequestId: requestId }]);
        onClose();
      }}>
        <FormError message={resolve.error ? errorMessage(resolve.error) : null} />
        <Field label="What did it cost?">{(p) => <Input {...p} inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="₹0" className="tabular" autoFocus />}</Field>
        <div className="flex flex-wrap gap-2">
          {cats.map((c) => {
            const meta = CATEGORY_META[c.name.toLowerCase()];
            return (
              <button key={c.id} type="button" aria-pressed={categoryId === c.id} onClick={() => setCategoryId(categoryId === c.id ? null : c.id)}
                className={cn('flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-medium',
                  categoryId === c.id ? 'border-accent bg-accent-soft text-accent' : 'border-border text-ink-muted hover:bg-surface-2')}>
                {meta && <meta.icon className="size-4" aria-hidden />} {c.name}
              </button>
            );
          })}
        </div>
        <Button type="submit" block loading={resolve.isPending} disabled={value === null}>
          Record purchase{value !== null ? ` of ${formatMinor(value)}` : ''}
        </Button>
      </form>
    </Sheet>
  );
}
