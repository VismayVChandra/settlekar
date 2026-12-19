import { fnv1a32 } from './hash.js';
import { MoneyError, type Minor } from './types.js';

export interface WeightedKey {
  /** Stable identity (usually a member id). Tie-breaks depend on it, never on array position. */
  key: string;
  weight: bigint;
}

/**
 * Divide a non-negative integer `total` across `parts` in proportion to their weights, so that
 * the results are integers that sum to exactly `total` (largest remainder method).
 *
 * Leftover units go to the largest fractional remainders. Ties are broken by
 * hash(seed + key), then by key, so:
 *  - the same input always gives the same output (reproducible on client and server);
 *  - reordering `parts` never changes anyone's amount;
 *  - across many expenses (different seeds) the stray paisa does not always land on one person.
 *
 * Every result is within 1 unit of the exact fraction total * w / W.
 */
export function apportion(total: Minor, parts: readonly WeightedKey[], seed: string): Minor[] {
  if (total < 0n) throw new MoneyError('apportion: total must be >= 0');
  if (parts.length === 0) throw new MoneyError('apportion: no parts');
  let W = 0n;
  const seen = new Set<string>();
  for (const p of parts) {
    if (p.weight < 0n) throw new MoneyError('apportion: negative weight');
    if (seen.has(p.key)) throw new MoneyError(`apportion: duplicate key ${p.key}`);
    seen.add(p.key);
    W += p.weight;
  }
  if (W === 0n) throw new MoneyError('apportion: weights sum to 0');

  const base = parts.map((p) => (total * p.weight) / W); // floor, since all operands >= 0
  let leftover = total - base.reduce((a, b) => a + b, 0n); // 0 <= leftover < parts.length

  const order = parts
    .map((p, i) => ({ i, key: p.key, rem: (total * p.weight) % W, tie: fnv1a32(`${seed}:${p.key}`) }))
    .sort((a, b) =>
      a.rem !== b.rem ? (b.rem > a.rem ? 1 : -1) : a.tie !== b.tie ? a.tie - b.tie : a.key < b.key ? -1 : 1,
    );

  for (const o of order) {
    if (leftover === 0n) break;
    base[o.i]! += 1n;
    leftover -= 1n;
  }
  return base;
}
