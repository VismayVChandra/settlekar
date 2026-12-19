import { MoneyError, type MemberId, type Minor } from './types.js';

export interface LedgerExpense {
  kind: 'expense' | 'refund';
  status: 'active' | 'voided';
  payers: { memberId: MemberId; amount: Minor }[];
  participants: { memberId: MemberId; amount: Minor }[];
}

export type SettlementStatus = 'pending' | 'confirmed' | 'disputed' | 'cancelled';

export interface LedgerSettlement {
  from: MemberId;
  to: MemberId;
  amount: Minor;
  status: SettlementStatus;
}

/**
 * Mirror of the `member_balances` SQL view, so the UI can show the same numbers the database
 * derives. Positive = is owed, negative = owes. The sum over a space is always 0.
 *
 * @param includePending also count pending settlements (the "projected after pending" figure).
 */
export function computeBalances(
  expenses: readonly LedgerExpense[],
  settlements: readonly LedgerSettlement[],
  { includePending = false }: { includePending?: boolean } = {},
): Map<MemberId, Minor> {
  const bal = new Map<MemberId, Minor>();
  const add = (m: MemberId, d: Minor) => bal.set(m, (bal.get(m) ?? 0n) + d);

  for (const e of expenses) {
    if (e.status !== 'active') continue;
    const sign = e.kind === 'refund' ? -1n : 1n;
    for (const p of e.payers) add(p.memberId, sign * p.amount);
    for (const x of e.participants) add(x.memberId, -sign * x.amount);
  }
  for (const s of settlements) {
    if (s.status === 'confirmed' || (includePending && s.status === 'pending')) {
      add(s.from, s.amount);
      add(s.to, -s.amount);
    }
  }
  return bal;
}

export function assertZeroSum(bal: ReadonlyMap<MemberId, Minor>): void {
  let s = 0n;
  for (const v of bal.values()) s += v;
  if (s !== 0n) throw new MoneyError(`balances do not sum to zero (off by ${s})`);
}
