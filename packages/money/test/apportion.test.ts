import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { apportion, MoneyError } from '../src/index.js';

const keys = (n: number) => Array.from({ length: n }, (_, i) => `m${i}`);
const parts = (ws: bigint[]) => ws.map((weight, i) => ({ key: `m${i}`, weight }));

describe('apportion', () => {
  it('₹100 across 3 is 3334 / 3333 / 3333 in some order', () => {
    const r = apportion(10000n, parts([1n, 1n, 1n]), 'seed');
    expect([...r].sort()).toEqual([3333n, 3333n, 3334n]);
  });

  it('exact divisions need no rounding', () => {
    expect(apportion(80000n, parts([1n, 1n, 1n, 1n]), 's')).toEqual([20000n, 20000n, 20000n, 20000n]);
  });

  it('zero weights receive nothing', () => {
    expect(apportion(101n, parts([0n, 1n, 1n]), 's')[0]).toBe(0n);
  });

  it('rejects bad input', () => {
    expect(() => apportion(-1n, parts([1n]), 's')).toThrow(MoneyError);
    expect(() => apportion(1n, parts([0n, 0n]), 's')).toThrow(MoneyError);
    expect(() => apportion(1n, [], 's')).toThrow(MoneyError);
    expect(() => apportion(1n, [{ key: 'a', weight: 1n }, { key: 'a', weight: 1n }], 's')).toThrow(MoneyError);
  });

  it('spreads the stray paisa across members over many expenses', () => {
    const wins = new Map<string, number>();
    for (let e = 0; e < 3000; e++) {
      const r = apportion(100n, parts([1n, 1n, 1n]), `expense-${e}`);
      const winner = `m${r.indexOf(34n)}`;
      wins.set(winner, (wins.get(winner) ?? 0) + 1);
    }
    for (const k of keys(3)) expect(wins.get(k)!).toBeGreaterThan(800); // ~1000 each
  });

  const arbCase = fc.record({
    total: fc.bigInt({ min: 0n, max: 10n ** 12n }),
    weights: fc.array(fc.bigInt({ min: 0n, max: 10_000n }), { minLength: 1, maxLength: 20 }).filter((w) => w.some((x) => x > 0n)),
    seed: fc.string(),
  });

  it('property: parts sum to the total', () => {
    fc.assert(fc.property(arbCase, ({ total, weights, seed }) => {
      const r = apportion(total, parts(weights), seed);
      expect(r.reduce((a, b) => a + b, 0n)).toBe(total);
    }));
  });

  it('property: each part is within 1 unit of the exact fraction', () => {
    fc.assert(fc.property(arbCase, ({ total, weights, seed }) => {
      const W = weights.reduce((a, b) => a + b, 0n);
      apportion(total, parts(weights), seed).forEach((p, i) => {
        const floor = (total * weights[i]!) / W;
        expect(p === floor || p === floor + 1n).toBe(true);
      });
    }));
  });

  it('property: deterministic and independent of member order', () => {
    fc.assert(fc.property(arbCase, fc.integer(), ({ total, weights, seed }, shift) => {
      const ps = parts(weights);
      const a = apportion(total, ps, seed);
      expect(apportion(total, ps, seed)).toEqual(a);
      const k = Math.abs(shift) % ps.length;
      const rotated = [...ps.slice(k), ...ps.slice(0, k)];
      const b = apportion(total, rotated, seed);
      const byKey = new Map(rotated.map((p, i) => [p.key, b[i]!]));
      ps.forEach((p, i) => expect(byKey.get(p.key)).toBe(a[i]));
    }));
  });
});
