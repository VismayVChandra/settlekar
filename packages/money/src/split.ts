import { apportion } from './apportion.js';
import { fail, ok, sumMinor, type MemberAmount, type MemberId, type Minor, type Result } from './types.js';

export const BPS_TOTAL = 10_000n; // 100.00%

export interface ItemSpec {
  id: string;
  name?: string;
  amount: Minor;
  /** Who shares this item; weight 1 each for an even split of the item. */
  assignees: { memberId: MemberId; weight: bigint }[];
}

export type ChargeKind = 'tax' | 'tip' | 'service' | 'delivery' | 'discount' | 'other';

export interface ChargeSpec {
  id: string;
  kind: ChargeKind;
  /** Signed: discounts are negative. */
  amount: Minor;
  allocation: 'equal' | 'proportional' | 'custom';
  /** Required for `custom`; signed amounts that sum to `amount`. */
  custom?: MemberAmount[];
}

export type SplitSpec =
  | { method: 'equal'; participants: MemberId[] }
  | { method: 'exact'; amounts: MemberAmount[] }
  | { method: 'percent'; bps: { memberId: MemberId; bps: bigint }[] }
  | { method: 'shares'; weights: { memberId: MemberId; weight: bigint }[] }
  | { method: 'items'; items: ItemSpec[]; charges: ChargeSpec[] };

export type SplitMethod = SplitSpec['method'];

export interface Share {
  memberId: MemberId;
  share: Minor;
  /** The raw input stored in expense_participants.split_input: bps, weight or exact amount. */
  splitInput: bigint | null;
}

export type SplitErrorCode =
  | 'TOTAL_NOT_POSITIVE'
  | 'NO_PARTICIPANTS'
  | 'DUPLICATE_MEMBER'
  | 'NEGATIVE_VALUE'
  | 'ZERO_WEIGHT'
  | 'EXACT_SUM_MISMATCH'
  | 'PERCENT_SUM_MISMATCH'
  | 'ITEM_NOT_POSITIVE'
  | 'ITEM_NO_ASSIGNEES'
  | 'ITEMS_SUM_MISMATCH'
  | 'CHARGE_CUSTOM_MISMATCH'
  | 'CHARGE_UNKNOWN_MEMBER'
  | 'CHARGE_NO_BASIS'
  | 'NEGATIVE_SHARE';

export interface SplitError {
  code: SplitErrorCode;
  message: string;
  memberId?: MemberId;
  ref?: string;
}

const err = (code: SplitErrorCode, message: string, extra: Partial<SplitError> = {}): SplitError => ({
  code,
  message,
  ...extra,
});

function findDuplicates(ids: readonly MemberId[]): MemberId[] {
  const seen = new Set<MemberId>();
  const dups = new Set<MemberId>();
  for (const id of ids) (seen.has(id) ? dups : seen).add(id);
  return [...dups];
}

/**
 * Turn a split specification into exact per-member shares that sum to `total`.
 * `seed` must be the same on client and server (use the expense's client_request_id).
 */
export function computeShares(total: Minor, spec: SplitSpec, seed: string): Result<Share[], SplitError> {
  if (total <= 0n) return fail([err('TOTAL_NOT_POSITIVE', 'Amount must be greater than zero')]);

  switch (spec.method) {
    case 'equal': {
      const ids = spec.participants;
      if (ids.length === 0) return fail([err('NO_PARTICIPANTS', 'Pick at least one person')]);
      const dups = findDuplicates(ids);
      if (dups.length) return fail(dups.map((m) => err('DUPLICATE_MEMBER', 'Listed twice', { memberId: m })));
      const parts = apportion(total, ids.map((key) => ({ key, weight: 1n })), seed);
      return ok(ids.map((memberId, i) => ({ memberId, share: parts[i]!, splitInput: null })));
    }

    case 'exact': {
      const rows = spec.amounts;
      const errors = baseChecks(rows.map((r) => r.memberId));
      for (const r of rows) if (r.amount < 0n) errors.push(err('NEGATIVE_VALUE', 'Amount cannot be negative', { memberId: r.memberId }));
      if (errors.length) return fail(errors);
      const s = sumMinor(rows.map((r) => r.amount));
      if (s !== total)
        return fail([err('EXACT_SUM_MISMATCH', `Amounts add up to ${s}, expected ${total} (${s > total ? 'over' : 'under'} by ${abs(s - total)})`)]);
      return ok(rows.map((r) => ({ memberId: r.memberId, share: r.amount, splitInput: r.amount })));
    }

    case 'percent': {
      const rows = spec.bps;
      const errors = baseChecks(rows.map((r) => r.memberId));
      for (const r of rows) if (r.bps < 0n) errors.push(err('NEGATIVE_VALUE', 'Percentage cannot be negative', { memberId: r.memberId }));
      if (errors.length) return fail(errors);
      const s = sumMinor(rows.map((r) => r.bps));
      if (s !== BPS_TOTAL) return fail([err('PERCENT_SUM_MISMATCH', `Percentages add up to ${fmtBps(s)}, expected 100%`)]);
      const parts = apportion(total, rows.map((r) => ({ key: r.memberId, weight: r.bps })), seed);
      return ok(rows.map((r, i) => ({ memberId: r.memberId, share: parts[i]!, splitInput: r.bps })));
    }

    case 'shares': {
      const rows = spec.weights;
      const errors = baseChecks(rows.map((r) => r.memberId));
      for (const r of rows) if (r.weight <= 0n) errors.push(err('ZERO_WEIGHT', 'Shares must be at least 1', { memberId: r.memberId }));
      if (errors.length) return fail(errors);
      const parts = apportion(total, rows.map((r) => ({ key: r.memberId, weight: r.weight })), seed);
      return ok(rows.map((r, i) => ({ memberId: r.memberId, share: parts[i]!, splitInput: r.weight })));
    }

    case 'items':
      return itemShares(total, spec.items, spec.charges, seed);
  }
}

function baseChecks(ids: readonly MemberId[]): SplitError[] {
  if (ids.length === 0) return [err('NO_PARTICIPANTS', 'Pick at least one person')];
  return findDuplicates(ids).map((m) => err('DUPLICATE_MEMBER', 'Listed twice', { memberId: m }));
}

function itemShares(total: Minor, items: ItemSpec[], charges: ChargeSpec[], seed: string): Result<Share[], SplitError> {
  const errors: SplitError[] = [];
  if (items.length === 0) errors.push(err('NO_PARTICIPANTS', 'Add at least one item'));

  // Members in first-appearance order, so output order is predictable for the UI.
  const order: MemberId[] = [];
  const subtotal = new Map<MemberId, Minor>();
  const touch = (m: MemberId) => {
    if (!subtotal.has(m)) {
      subtotal.set(m, 0n);
      order.push(m);
    }
  };

  for (const item of items) {
    if (item.amount <= 0n) errors.push(err('ITEM_NOT_POSITIVE', 'Item price must be greater than zero', { ref: item.id }));
    if (item.assignees.length === 0) errors.push(err('ITEM_NO_ASSIGNEES', 'Pick who had this item', { ref: item.id }));
    for (const d of findDuplicates(item.assignees.map((a) => a.memberId)))
      errors.push(err('DUPLICATE_MEMBER', 'Listed twice on one item', { memberId: d, ref: item.id }));
    for (const a of item.assignees)
      if (a.weight <= 0n) errors.push(err('ZERO_WEIGHT', 'Item shares must be at least 1', { memberId: a.memberId, ref: item.id }));
  }
  if (errors.length) return fail(errors);

  for (const item of items) {
    const parts = apportion(item.amount, item.assignees.map((a) => ({ key: a.memberId, weight: a.weight })), `${seed}:item:${item.id}`);
    item.assignees.forEach((a, i) => {
      touch(a.memberId);
      subtotal.set(a.memberId, subtotal.get(a.memberId)! + parts[i]!);
    });
  }

  const itemsTotal = sumMinor(items.map((i) => i.amount));
  const chargesTotal = sumMinor(charges.map((c) => c.amount));
  if (itemsTotal + chargesTotal !== total)
    return fail([err('ITEMS_SUM_MISMATCH', `Items ${itemsTotal} + charges ${chargesTotal} = ${itemsTotal + chargesTotal}, expected ${total}`)]);

  const final = new Map(subtotal);
  for (const c of charges) {
    if (c.amount === 0n) continue;
    const magnitude = abs(c.amount);
    const sign = c.amount < 0n ? -1n : 1n;
    let alloc: Map<MemberId, Minor>;

    if (c.allocation === 'custom') {
      const rows = c.custom ?? [];
      for (const r of rows) if (!subtotal.has(r.memberId)) errors.push(err('CHARGE_UNKNOWN_MEMBER', 'Not on any item', { memberId: r.memberId, ref: c.id }));
      for (const d of findDuplicates(rows.map((r) => r.memberId))) errors.push(err('DUPLICATE_MEMBER', 'Listed twice', { memberId: d, ref: c.id }));
      if (sumMinor(rows.map((r) => r.amount)) !== c.amount)
        errors.push(err('CHARGE_CUSTOM_MISMATCH', `Custom amounts for ${c.kind} must add up to ${c.amount}`, { ref: c.id }));
      alloc = new Map(rows.map((r) => [r.memberId, r.amount]));
    } else {
      const weights = order.map((m) => ({ key: m, weight: c.allocation === 'equal' ? 1n : subtotal.get(m)! }));
      if (weights.every((w) => w.weight === 0n)) {
        errors.push(err('CHARGE_NO_BASIS', `Nothing to allocate ${c.kind} against`, { ref: c.id }));
        continue;
      }
      const parts = apportion(magnitude, weights, `${seed}:charge:${c.id}`);
      alloc = new Map(order.map((m, i) => [m, sign * parts[i]!]));
    }
    for (const [m, v] of alloc) if (final.has(m)) final.set(m, final.get(m)! + v);
  }

  for (const [m, v] of final) if (v < 0n) errors.push(err('NEGATIVE_SHARE', 'Discount is larger than this person’s items', { memberId: m }));
  if (errors.length) return fail(errors);

  return ok(order.map((memberId) => ({ memberId, share: final.get(memberId)!, splitInput: null })));
}

const abs = (x: bigint) => (x < 0n ? -x : x);
const fmtBps = (b: bigint) => `${b / 100n}.${(abs(b) % 100n).toString().padStart(2, '0')}%`;
