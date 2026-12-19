import { readFileSync } from 'node:fs';
import type { LedgerExpense, LedgerSettlement, SplitSpec } from '../src/index.js';

export interface Golden {
  splits: { name: string; total: bigint; seed: string; spec: SplitSpec; expected: Record<string, bigint> }[];
  ledgers: {
    name: string;
    expenses: LedgerExpense[];
    settlements: LedgerSettlement[];
    expectedBalances: Record<string, bigint>;
    expectedSuggestions: { from: string; to: string; amount: bigint }[];
  }[];
}

/** Load golden.json, turning every all-digit string (optionally signed) into a bigint. */
export const loadGolden = (): Golden =>
  JSON.parse(readFileSync(new URL('./golden.json', import.meta.url), 'utf8'), (k, v) =>
    typeof v === 'string' && /^-?\d+$/.test(v) && k !== 'name' ? BigInt(v) : v,
  ) as Golden;
