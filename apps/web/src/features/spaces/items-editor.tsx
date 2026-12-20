import type { ExpenseDetail, Member } from '@settlekar/api';
import { formatMinor, parseAmount, type ChargeSpec, type ItemSpec } from '@settlekar/money';
import { Plus, Trash2 } from 'lucide-react';
import { Input } from '@/components/ui/field';
import { Avatar } from '@/components/ui/misc';
import { cn } from '@/lib/cn';
import { minorToInput } from '@/lib/format';

export interface ItemRow {
  id: string;
  name: string;
  price: string;
  who: Record<string, boolean>;
}

/** The four charges people actually see on Indian bills. Discount is entered positive, stored negative. */
export type ChargeKey = 'tax' | 'service' | 'tip' | 'discount';
export const CHARGES: { key: ChargeKey; label: string; hint: string; allocation: 'proportional' | 'equal' }[] = [
  { key: 'tax', label: 'Tax / GST', hint: 'split by what each person had', allocation: 'proportional' },
  { key: 'service', label: 'Service charge', hint: 'split by what each person had', allocation: 'proportional' },
  { key: 'tip', label: 'Tip', hint: 'split equally', allocation: 'equal' },
  { key: 'discount', label: 'Discount', hint: 'taken off by what each person had', allocation: 'proportional' },
];

export interface ItemsState {
  items: ItemRow[];
  charges: Record<ChargeKey, string>;
}

export const emptyItems = (people: Member[]): ItemsState => ({
  items: [newItem(people)],
  charges: { tax: '', service: '', tip: '', discount: '' },
});

const newItem = (people: Member[], everyone = true): ItemRow => ({
  id: crypto.randomUUID(),
  name: '',
  price: '',
  who: Object.fromEntries(people.map((m) => [m.id, everyone])),
});

/** Rebuild the editor from a saved expense, for editing. */
export function itemsFromExpense(e: ExpenseDetail, people: Member[]): ItemsState {
  const charges: Record<ChargeKey, string> = { tax: '', service: '', tip: '', discount: '' };
  for (const c of e.charges) {
    const key = (c.kind === 'delivery' || c.kind === 'other' ? 'service' : c.kind) as ChargeKey;
    charges[key] = minorToInput(c.amount_minor < 0n ? -c.amount_minor : c.amount_minor);
  }
  return {
    items: e.items.map((i) => ({
      id: i.id,
      name: i.name,
      price: minorToInput(i.amount_minor),
      who: Object.fromEntries(people.map((m) => [m.id, i.assignees.some((a) => a.member_id === m.id)])),
    })),
    charges,
  };
}

/** Turn the editor into the money engine's spec. Returns null while something is unparseable. */
export function itemsToSpec(st: ItemsState): { items: ItemSpec[]; charges: ChargeSpec[]; total: bigint } | null {
  const items: ItemSpec[] = [];
  for (const row of st.items) {
    if (!row.name.trim() && !row.price.trim()) continue; // ignore an untouched blank row
    const p = parseAmount(row.price);
    if (!p.ok || p.value <= 0n) return null;
    items.push({
      id: row.id,
      name: row.name.trim() || 'Item',
      amount: p.value,
      assignees: Object.entries(row.who).filter(([, on]) => on).map(([memberId]) => ({ memberId, weight: 1n })),
    });
  }
  if (!items.length) return null;
  const charges: ChargeSpec[] = [];
  for (const c of CHARGES) {
    const raw = st.charges[c.key].trim();
    if (!raw) continue;
    const p = parseAmount(raw);
    if (!p.ok) return null;
    if (p.value === 0n) continue;
    charges.push({ id: c.key, kind: c.key, amount: c.key === 'discount' ? -p.value : p.value, allocation: c.allocation });
  }
  const total = items.reduce((a, i) => a + i.amount, 0n) + charges.reduce((a, c) => a + c.amount, 0n);
  return { items, charges, total };
}

export function ItemsEditor({
  people,
  value,
  onChange,
  nameOf,
}: {
  people: Member[];
  value: ItemsState;
  onChange: (v: ItemsState) => void;
  nameOf: (id: string) => string;
}) {
  const setItem = (id: string, patch: Partial<ItemRow>) => onChange({ ...value, items: value.items.map((i) => (i.id === id ? { ...i, ...patch } : i)) });
  const subtotal = value.items.reduce((a, i) => { const p = parseAmount(i.price); return a + (p.ok ? p.value : 0n); }, 0n);

  return (
    <div className="space-y-4">
      <ul className="space-y-3">
        {value.items.map((row, n) => (
          <li key={row.id} className="rounded-control border border-border p-3">
            <div className="flex items-center gap-2">
              <Input aria-label={`Item ${n + 1} name`} value={row.name} placeholder={n === 0 ? 'Paneer tikka' : 'Item'} maxLength={120}
                onChange={(e) => setItem(row.id, { name: e.target.value })} className="h-10 flex-1" />
              <div className="relative w-28">
                <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-sm text-ink-muted">₹</span>
                <Input aria-label={`Item ${n + 1} price`} inputMode="decimal" value={row.price} placeholder="0"
                  onChange={(e) => setItem(row.id, { price: e.target.value })} className="h-10 pl-6 text-right tabular" />
              </div>
              <button type="button" aria-label={`Remove item ${n + 1}`} disabled={value.items.length === 1}
                onClick={() => onChange({ ...value, items: value.items.filter((i) => i.id !== row.id) })}
                className="rounded-full p-2 text-ink-faint hover:bg-surface-2 hover:text-danger disabled:opacity-30">
                <Trash2 className="size-4" />
              </button>
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label={`Who had item ${n + 1}`}>
              {people.map((m) => (
                <button key={m.id} type="button" aria-pressed={!!row.who[m.id]}
                  onClick={() => setItem(row.id, { who: { ...row.who, [m.id]: !row.who[m.id] } })}
                  className={cn('flex items-center gap-1.5 rounded-full border py-0.5 pl-0.5 pr-2.5 text-xs font-medium transition-colors',
                    row.who[m.id] ? 'border-accent bg-accent-soft text-accent' : 'border-border text-ink-faint line-through decoration-1 hover:bg-surface-2')}>
                  <Avatar name={m.display_name} size="sm" className="size-6 text-[10px] ring-0" /> {nameOf(m.id)}
                </button>
              ))}
            </div>
            {!Object.values(row.who).some(Boolean) && <p className="mt-1.5 text-xs text-danger">Pick who had this</p>}
          </li>
        ))}
      </ul>
      <button type="button" onClick={() => onChange({ ...value, items: [...value.items, newItem(people)] })}
        className="flex items-center gap-1.5 text-sm font-semibold text-accent hover:underline">
        <Plus className="size-4" aria-hidden /> Add item
      </button>

      <div className="rounded-control bg-surface-2/60 p-3">
        <p className="mb-2 flex justify-between text-sm"><span className="text-ink-muted">Items subtotal</span><span className="font-semibold tabular">{formatMinor(subtotal)}</span></p>
        <div className="space-y-2">
          {CHARGES.map((c) => (
            <div key={c.key} className="flex items-center gap-3">
              <span className="flex-1 text-sm">
                {c.label} <span className="text-xs text-ink-faint">· {c.hint}</span>
              </span>
              <div className="relative w-28">
                <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-sm text-ink-muted">{c.key === 'discount' ? '−₹' : '₹'}</span>
                <Input aria-label={c.label} inputMode="decimal" value={value.charges[c.key]} placeholder="0"
                  onChange={(e) => onChange({ ...value, charges: { ...value.charges, [c.key]: e.target.value } })}
                  className={cn('h-9 text-right tabular', c.key === 'discount' ? 'pl-8' : 'pl-6')} />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
