import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { assertZeroSum, computeBalances, computeRefund, suggestSettlements, type LedgerExpense, type Payment } from '../src/index.js';

const lunch: LedgerExpense = {
  kind: 'expense',
  status: 'active',
  payers: [{ memberId: 'vismay', amount: 50000n }, { memberId: 'a', amount: 30000n }],
  participants: ['vismay', 'a', 'b', 'c'].map((memberId) => ({ memberId, amount: 20000n })),
};

describe('balances', () => {
  it('multi-payer worked example: +300 / +100 / −200 / −200', () => {
    const b = computeBalances([lunch], []);
    expect(Object.fromEntries(b)).toEqual({ vismay: 30000n, a: 10000n, b: -20000n, c: -20000n });
    assertZeroSum(b);
  });
  it('only confirmed settlements count, unless projecting pending', () => {
    const s = [
      { from: 'b', to: 'vismay', amount: 20000n, status: 'confirmed' as const },
      { from: 'c', to: 'vismay', amount: 10000n, status: 'pending' as const },
      { from: 'c', to: 'a', amount: 10000n, status: 'disputed' as const },
    ];
    expect(Object.fromEntries(computeBalances([lunch], s))).toEqual({ vismay: 10000n, a: 10000n, b: 0n, c: -20000n });
    expect(computeBalances([lunch], s, { includePending: true }).get('c')).toBe(-10000n);
  });
  it('voided expenses are ignored and refunds reverse', () => {
    expect(computeBalances([{ ...lunch, status: 'voided' }], []).size).toBe(0);
    const refund = computeRefund({
      amount: 80000n,
      originalPayers: lunch.payers,
      originalShares: lunch.participants,
      alreadyRefunded: 0n,
      originalTotal: 80000n,
      seed: 'r',
    });
    expect(refund.ok).toBe(true);
    if (!refund.ok) return;
    const b = computeBalances([lunch, { kind: 'refund', status: 'active', payers: refund.value.payers, participants: refund.value.participants }], []);
    for (const v of b.values()) expect(v).toBe(0n);
  });
  it('refunds cannot exceed what is left', () => {
    const r = computeRefund({ amount: 30001n, originalPayers: lunch.payers, originalShares: lunch.participants, alreadyRefunded: 50000n, originalTotal: 80000n, seed: 'r' });
    expect(!r.ok && r.errors[0]!.code).toBe('REFUND_EXCEEDS_REMAINING');
  });
});

const apply = (bal: Map<string, bigint>, ps: Payment[]) => {
  const b = new Map(bal);
  for (const p of ps) {
    b.set(p.from, b.get(p.from)! + p.amount);
    b.set(p.to, b.get(p.to)! - p.amount);
  }
  return b;
};

describe('suggestSettlements', () => {
  it('worked example settles in 3 payments (no zero-sum subgroup, so n − 1 is optimal)', () => {
    const ps = suggestSettlements(computeBalances([lunch], []));
    expect(ps).toEqual([
      { from: 'b', to: 'vismay', amount: 20000n },
      { from: 'c', to: 'a', amount: 10000n },
      { from: 'c', to: 'vismay', amount: 10000n },
    ]);
    for (const v of apply(computeBalances([lunch], []), ps).values()) expect(v).toBe(0n);
  });

  it('exact solver finds the independent pairs greedy misses', () => {
    // Two pairs that cancel exactly, plus a tangle greedy splits badly.
    const bal = new Map<string, bigint>([['a', 500n], ['b', -500n], ['c', 300n], ['d', -200n], ['e', -100n], ['f', 700n], ['g', -700n]]);
    const exact = suggestSettlements(bal);
    const greedyOnly = suggestSettlements(bal, { exactLimit: 0 });
    expect(exact.length).toBe(7 - 3); // groups {a,b}, {f,g}, {c,d,e}
    expect(greedyOnly.length).toBeGreaterThanOrEqual(exact.length);
  });

  it('rejects balances that do not sum to zero', () => {
    expect(() => suggestSettlements(new Map([['a', 1n]]))).toThrow();
  });

  const arbBalances = fc.array(fc.bigInt({ min: -100_000n, max: 100_000n }), { minLength: 1, maxLength: 9 }).map((xs) => {
    const m = new Map<string, bigint>(xs.map((x, i) => [`m${i}`, x]));
    m.set('last', -xs.reduce((a, b) => a + b, 0n));
    return m;
  });

  it('property: suggestions zero every balance, with ≤ n−1 positive payments', () => {
    fc.assert(fc.property(arbBalances, fc.boolean(), (bal, useGreedy) => {
      const ps = suggestSettlements(bal, useGreedy ? { exactLimit: 0 } : {});
      for (const v of apply(bal, ps).values()) expect(v).toBe(0n);
      const nonZero = [...bal.values()].filter((v) => v !== 0n).length;
      expect(ps.length).toBeLessThanOrEqual(Math.max(0, nonZero - 1));
      expect(ps.every((p) => p.amount > 0n && p.from !== p.to)).toBe(true);
    }));
  });

  it('property: exact is never worse than greedy', () => {
    fc.assert(fc.property(arbBalances, (bal) => {
      expect(suggestSettlements(bal).length).toBeLessThanOrEqual(suggestSettlements(bal, { exactLimit: 0 }).length);
    }));
  });
});
