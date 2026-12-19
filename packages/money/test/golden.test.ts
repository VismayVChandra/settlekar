import { describe, expect, it } from 'vitest';
import { computeBalances, computeShares, suggestSettlements } from '../src/index.js';
import { loadGolden } from './golden.js';

const golden = loadGolden();

describe('golden splits', () => {
  it.each(golden.splits.map((g) => [g.name, g] as const))('%s', (_, g) => {
    const r = computeShares(g.total, g.spec, g.seed);
    expect(r.ok).toBe(true);
    if (r.ok) expect(Object.fromEntries(r.value.map((s) => [s.memberId, s.share]))).toEqual(g.expected);
  });
});

describe('golden ledgers', () => {
  it.each(golden.ledgers.map((g) => [g.name, g] as const))('%s', (_, g) => {
    const b = computeBalances(g.expenses, g.settlements);
    expect(Object.fromEntries(b)).toEqual(g.expectedBalances);
    expect(suggestSettlements(b)).toEqual(g.expectedSuggestions);
  });
});
