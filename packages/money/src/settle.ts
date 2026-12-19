import { assertZeroSum } from './balances.js';
import type { MemberId, Minor } from './types.js';

export interface Payment {
  from: MemberId;
  to: MemberId;
  amount: Minor;
}

export interface SuggestOptions {
  /** Use the exact minimum-payments solver up to this many non-zero members. Default 12. */
  exactLimit?: number;
}

/**
 * Suggest who should pay whom so that every balance reaches zero.
 *
 * - Greedy: largest debtor pays largest creditor; at most n - 1 payments.
 * - Exact (n <= exactLimit): the minimum is n - (max number of disjoint zero-sum groups), found
 *   with a bitmask DP over subsets; each group is then settled greedily in k - 1 payments.
 *
 * Output is deterministic: member ids break every tie.
 */
export function suggestSettlements(balances: ReadonlyMap<MemberId, Minor>, opts: SuggestOptions = {}): Payment[] {
  assertZeroSum(balances);
  const exactLimit = opts.exactLimit ?? 12;
  const entries = [...balances].filter(([, v]) => v !== 0n).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  if (entries.length === 0) return [];
  if (entries.length > exactLimit) return greedy(entries);
  return zeroSumGroups(entries).flatMap(greedy);
}

function greedy(entries: readonly [MemberId, Minor][]): Payment[] {
  const bal = entries.map(([m, v]) => ({ m, v }));
  const out: Payment[] = [];
  const pick = (want: 'credit' | 'debt') => {
    let best: { m: MemberId; v: Minor } | undefined;
    for (const b of bal) {
      if (want === 'credit' ? b.v <= 0n : b.v >= 0n) continue;
      const mag = b.v < 0n ? -b.v : b.v;
      const bestMag = best ? (best.v < 0n ? -best.v : best.v) : -1n;
      if (mag > bestMag) best = b; // entries are id-sorted, so ties keep the smallest id
    }
    return best;
  };
  for (;;) {
    const c = pick('credit');
    const d = pick('debt');
    if (!c || !d) break;
    const amt = c.v < -d.v ? c.v : -d.v;
    out.push({ from: d.m, to: c.m, amount: amt });
    c.v -= amt;
    d.v += amt;
  }
  return out;
}

/** Partition into the maximum number of disjoint subsets that each sum to zero. */
function zeroSumGroups(entries: readonly [MemberId, Minor][]): [MemberId, Minor][][] {
  const n = entries.length;
  const full = (1 << n) - 1;
  const sum: Minor[] = new Array(full + 1);
  sum[0] = 0n;
  for (let mask = 1; mask <= full; mask++) {
    const low = 31 - Math.clz32(mask & -mask);
    sum[mask] = sum[mask & (mask - 1)]! + entries[low]![1];
  }
  // dp[mask] = max zero-sum groups in a chain decomposition of `mask`.
  const dp = new Int8Array(full + 1);
  const parentBit = new Int8Array(full + 1);
  for (let mask = 1; mask <= full; mask++) {
    let best = -1;
    let bestBit = 0;
    for (let i = 0; i < n; i++) {
      if (!(mask & (1 << i))) continue;
      const v = dp[mask ^ (1 << i)]!;
      if (v > best) {
        best = v;
        bestBit = i;
      }
    }
    dp[mask] = best + (sum[mask] === 0n ? 1 : 0);
    parentBit[mask] = bestBit;
  }
  // Walk back from the full set; zero-sum masks on the path form a nested chain.
  const chain: number[] = [];
  for (let mask = full; mask !== 0; mask ^= 1 << parentBit[mask]!) if (sum[mask] === 0n) chain.push(mask);
  chain.reverse(); // smallest first
  const groups: [MemberId, Minor][][] = [];
  let prev = 0;
  for (const z of chain) {
    const diff = z & ~prev;
    groups.push(entries.filter((_, i) => diff & (1 << i)));
    prev = z;
  }
  return groups;
}
