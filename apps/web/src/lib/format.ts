import type { SpaceType } from '@settlekar/api';
import { toDecimalString } from '@settlekar/money';
import {
  BookOpen, Bus, Clapperboard, Hotel, Package, PartyPopper, Plane, ShoppingBag, Sparkles, Users, UtensilsCrossed, Wrench, type LucideIcon,
} from 'lucide-react';

export const CATEGORY_META: Record<string, { label: string; icon: LucideIcon }> = {
  food: { label: 'Food', icon: UtensilsCrossed },
  transport: { label: 'Transport', icon: Bus },
  shopping: { label: 'Shopping', icon: ShoppingBag },
  entertainment: { label: 'Entertainment', icon: Clapperboard },
  education: { label: 'Education', icon: BookOpen },
  stay: { label: 'Stay', icon: Hotel },
  other: { label: 'Other', icon: Package },
};

export const SPACE_TYPE_META: Record<SpaceType, { label: string; icon: LucideIcon }> = {
  friends: { label: 'Friends', icon: Users },
  trip: { label: 'Trip', icon: Plane },
  outing: { label: 'Outing', icon: PartyPopper },
  hostel: { label: 'Hostel / flat', icon: Hotel },
  project: { label: 'Project', icon: Wrench },
  custom: { label: 'Other', icon: Sparkles },
};

const time = new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit' });
const dayMonth = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short' });
const full = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

/** "Today, 1:30 pm" · "Yesterday, 9:05 am" · "12 Dec" · "12 Dec 2025" — in the viewer's time zone. */
export function formatWhen(iso: string, withTime = true): string {
  const d = new Date(iso);
  const now = new Date();
  const startOf = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((startOf(now) - startOf(d)) / 86_400_000);
  const t = withTime ? `, ${time.format(d)}` : '';
  if (days === 0) return `Today${t}`;
  if (days === 1) return `Yesterday${t}`;
  return d.getFullYear() === now.getFullYear() ? dayMonth.format(d) : full.format(d);
}

/** For <input type="datetime-local">: local time without seconds. */
export function toLocalInput(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** UPI deep link: opens the payer's own UPI app pre-filled. The app never touches the money. */
export function upiLink(v: { vpa: string; name: string; amount: bigint; note: string }): string {
  const q = new URLSearchParams({ pa: v.vpa, pn: v.name, am: toDecimalString(v.amount), cu: 'INR', tn: v.note.slice(0, 60) });
  return `upi://pay?${q.toString()}`;
}

/** Paise → editable rupee string ("1250.50" → "1250.5" stays exact, "100000" → "1000"). */
export function minorToInput(minor: bigint): string {
  return toDecimalString(minor).replace(/\.00$/, '');
}
