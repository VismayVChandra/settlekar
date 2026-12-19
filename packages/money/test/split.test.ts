import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { buildExpense, computeShares, validatePayers, type Share, type SplitSpec } from '../src/index.js';

const shareOf = (shares: Share[], m: string) => shares.find((s) => s.memberId === m)!.share;
const must = <T>(r: { ok: true; value: T } | { ok: false; errors: unknown[] }): T => {
  if (!r.ok) throw new Error(JSON.stringify(r.errors, (_, v) => (typeof v === 'bigint' ? v.toString() : v)));
  return r.value;
};
const codes = (r: { ok: boolean; errors?: { code: string }[] }) => (r.ok ? [] : r.errors!.map((e) => e.code));

describe('equal', () => {
  it('splits and records no raw input', () => {
    const s = must(computeShares(80000n, { method: 'equal', participants: ['v', 'a', 'b', 'c'] }, 'x'));
    expect(s.map((x) => x.share)).toEqual([20000n, 20000n, 20000n, 20000n]);
    expect(s.every((x) => x.splitInput === null)).toBe(true);
  });
  it('rejects empty and duplicate participants', () => {
    expect(codes(computeShares(100n, { method: 'equal', participants: [] }, 'x'))).toEqual(['NO_PARTICIPANTS']);
    expect(codes(computeShares(100n, { method: 'equal', participants: ['a', 'a'] }, 'x'))).toEqual(['DUPLICATE_MEMBER']);
  });
  it('rejects a non-positive total', () => {
    expect(codes(computeShares(0n, { method: 'equal', participants: ['a'] }, 'x'))).toEqual(['TOTAL_NOT_POSITIVE']);
  });
});

describe('exact', () => {
  it('uses amounts as given', () => {
    const s = must(computeShares(1000n, { method: 'exact', amounts: [{ memberId: 'a', amount: 700n }, { memberId: 'b', amount: 300n }] }, 'x'));
    expect(shareOf(s, 'a')).toBe(700n);
    expect(s[0]!.splitInput).toBe(700n);
  });
  it('reports how far off the sum is', () => {
    const r = computeShares(1000n, { method: 'exact', amounts: [{ memberId: 'a', amount: 700n }, { memberId: 'b', amount: 200n }] }, 'x');
    expect(codes(r)).toEqual(['EXACT_SUM_MISMATCH']);
    expect(!r.ok && r.errors[0]!.message).toContain('under by 100');
  });
  it('allows a zero share but not a negative one', () => {
    expect(computeShares(10n, { method: 'exact', amounts: [{ memberId: 'a', amount: 10n }, { memberId: 'b', amount: 0n }] }, 'x').ok).toBe(true);
    expect(codes(computeShares(10n, { method: 'exact', amounts: [{ memberId: 'a', amount: 11n }, { memberId: 'b', amount: -1n }] }, 'x'))).toEqual(['NEGATIVE_VALUE']);
  });
});

describe('percent', () => {
  it('must total exactly 100.00%', () => {
    expect(codes(computeShares(100n, { method: 'percent', bps: [{ memberId: 'a', bps: 3333n }, { memberId: 'b', bps: 3333n }, { memberId: 'c', bps: 3333n }] }, 'x'))).toEqual(['PERCENT_SUM_MISMATCH']);
  });
  it('60/40 of ₹999.99', () => {
    const s = must(computeShares(99999n, { method: 'percent', bps: [{ memberId: 'a', bps: 6000n }, { memberId: 'b', bps: 4000n }] }, 'x'));
    expect(shareOf(s, 'a') + shareOf(s, 'b')).toBe(99999n);
    expect([59999n, 60000n]).toContain(shareOf(s, 'a'));
    expect(s[0]!.splitInput).toBe(6000n);
  });
});

describe('shares', () => {
  it('2:1:1 of ₹1,000', () => {
    const s = must(computeShares(100000n, { method: 'shares', weights: [{ memberId: 'a', weight: 2n }, { memberId: 'b', weight: 1n }, { memberId: 'c', weight: 1n }] }, 'x'));
    expect(s.map((x) => x.share)).toEqual([50000n, 25000n, 25000n]);
  });
  it('rejects zero weights', () => {
    expect(codes(computeShares(100n, { method: 'shares', weights: [{ memberId: 'a', weight: 0n }] }, 'x'))).toEqual(['ZERO_WEIGHT']);
  });
});

describe('items with charges', () => {
  const base: SplitSpec = {
    method: 'items',
    items: [
      { id: 'pizza', amount: 60000n, assignees: [{ memberId: 'a', weight: 1n }, { memberId: 'b', weight: 1n }] },
      { id: 'coke', amount: 10000n, assignees: [{ memberId: 'a', weight: 1n }] },
      { id: 'salad', amount: 20000n, assignees: [{ memberId: 'c', weight: 1n }] },
    ],
    charges: [],
  };
  it('subtotals per person', () => {
    const s = must(computeShares(90000n, base, 'x'));
    expect([shareOf(s, 'a'), shareOf(s, 'b'), shareOf(s, 'c')]).toEqual([40000n, 30000n, 20000n]);
  });
  it('proportional tax, equal tip, discount', () => {
    const spec: SplitSpec = {
      ...base,
      charges: [
        { id: 'gst', kind: 'tax', amount: 4500n, allocation: 'proportional' }, // 5% of 900
        { id: 'tip', kind: 'tip', amount: 3000n, allocation: 'equal' },
        { id: 'off', kind: 'discount', amount: -9000n, allocation: 'proportional' },
      ],
    };
    const s = must(computeShares(90000n + 4500n + 3000n - 9000n, spec, 'x'));
    expect(shareOf(s, 'a')).toBe(40000n + 2000n + 1000n - 4000n);
    expect(shareOf(s, 'b')).toBe(30000n + 1500n + 1000n - 3000n);
    expect(shareOf(s, 'c')).toBe(20000n + 1000n + 1000n - 2000n);
  });
  it('custom charge must add up', () => {
    const spec: SplitSpec = { ...base, charges: [{ id: 'd', kind: 'delivery', amount: 5000n, allocation: 'custom', custom: [{ memberId: 'a', amount: 4000n }] }] };
    expect(codes(computeShares(95000n, spec, 'x'))).toEqual(['CHARGE_CUSTOM_MISMATCH']);
  });
  it('total must equal items + charges', () => {
    expect(codes(computeShares(1n, base, 'x'))).toEqual(['ITEMS_SUM_MISMATCH']);
  });
  it('a discount cannot push a share below zero', () => {
    const spec: SplitSpec = { ...base, charges: [{ id: 'off', kind: 'discount', amount: -25000n, allocation: 'custom', custom: [{ memberId: 'c', amount: -25000n }] }] };
    expect(codes(computeShares(65000n, spec, 'x'))).toEqual(['NEGATIVE_SHARE']);
  });
});

describe('payers', () => {
  it('multiple payers must add up to the bill', () => {
    expect(validatePayers(80000n, [{ memberId: 'v', amount: 50000n }, { memberId: 'a', amount: 30000n }])).toEqual([]);
    expect(validatePayers(80000n, [{ memberId: 'v', amount: 50000n }]).map((e) => e.code)).toEqual(['PAYERS_SUM_MISMATCH']);
    expect(validatePayers(80000n, []).map((e) => e.code)).toEqual(['NO_PAYERS']);
  });
});

describe('property: every method sums to the total', () => {
  const members = fc.uniqueArray(fc.string({ minLength: 1, maxLength: 6 }), { minLength: 1, maxLength: 12 });
  const total = fc.bigInt({ min: 1n, max: 10n ** 10n });
  it('equal and shares', () => {
    fc.assert(fc.property(total, members, fc.string(), (t, ms, seed) => {
      for (const spec of [
        { method: 'equal', participants: ms } as const,
        { method: 'shares', weights: ms.map((m, i) => ({ memberId: m, weight: BigInt(i + 1) })) } as const,
      ]) {
        const s = must(computeShares(t, spec, seed));
        expect(s.reduce((a, x) => a + x.share, 0n)).toBe(t);
        expect(s.every((x) => x.share >= 0n)).toBe(true);
      }
    }));
  });
  it('items with random proportional charges', () => {
    const item = fc.record({ amount: fc.bigInt({ min: 1n, max: 10n ** 7n }), who: fc.uniqueArray(fc.integer({ min: 0, max: 5 }), { minLength: 1, maxLength: 6 }) });
    fc.assert(fc.property(fc.array(item, { minLength: 1, maxLength: 8 }), fc.bigInt({ min: 0n, max: 10n ** 6n }), fc.string(), (items, tax, seed) => {
      const spec: SplitSpec = {
        method: 'items',
        items: items.map((it, i) => ({ id: `i${i}`, amount: it.amount, assignees: it.who.map((w) => ({ memberId: `m${w}`, weight: 1n })) })),
        charges: [{ id: 'tax', kind: 'tax', amount: tax, allocation: 'proportional' }],
      };
      const t = items.reduce((a, it) => a + it.amount, 0n) + tax;
      const s = must(computeShares(t, spec, seed));
      expect(s.reduce((a, x) => a + x.share, 0n)).toBe(t);
    }));
  });
});

describe('buildExpense', () => {
  it('collects payer and split errors together', () => {
    const r = buildExpense({ total: 100n, payers: [], split: { method: 'equal', participants: [] }, seed: 's' });
    expect(codes(r).sort()).toEqual(['NO_PARTICIPANTS', 'NO_PAYERS']);
  });
});
