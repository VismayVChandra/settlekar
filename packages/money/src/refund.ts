import { apportion } from './apportion.js';
import { fail, ok, sumMinor, type MemberAmount, type Minor, type Result } from './types.js';

export interface RefundInput {
  amount: Minor;
  /** Original expense's payer and participant rows. */
  originalPayers: MemberAmount[];
  originalShares: MemberAmount[];
  /** Sum of earlier active refunds against the same expense. */
  alreadyRefunded: Minor;
  originalTotal: Minor;
  seed: string;
}

export interface RefundRows {
  /** Who receives the money back, proportional to what they originally paid. */
  payers: MemberAmount[];
  /** Whose consumption is reduced, proportional to their original shares. */
  participants: MemberAmount[];
}

export type RefundError = { code: 'REFUND_NOT_POSITIVE' | 'REFUND_EXCEEDS_REMAINING'; message: string };

/**
 * A refund is a new expense of kind 'refund' that reverses the original proportionally.
 * Its rows are positive here; the balance view counts kind='refund' with the opposite sign.
 */
export function computeRefund(r: RefundInput): Result<RefundRows, RefundError> {
  if (r.amount <= 0n) return fail([{ code: 'REFUND_NOT_POSITIVE', message: 'Refund must be greater than zero' }]);
  const remaining = r.originalTotal - r.alreadyRefunded;
  if (r.amount > remaining)
    return fail([{ code: 'REFUND_EXCEEDS_REMAINING', message: `Only ${remaining} is left to refund` }]);

  const spread = (rows: MemberAmount[], tag: string): MemberAmount[] => {
    const nonZero = rows.filter((x) => x.amount > 0n);
    const parts = apportion(r.amount, nonZero.map((x) => ({ key: x.memberId, weight: x.amount })), `${r.seed}:${tag}`);
    return nonZero.map((x, i) => ({ memberId: x.memberId, amount: parts[i]! })).filter((x) => x.amount > 0n);
  };
  const payers = spread(r.originalPayers, 'payers');
  const participants = spread(r.originalShares, 'shares');
  // Sanity: both sides must equal the refund amount.
  if (sumMinor(payers.map((p) => p.amount)) !== r.amount || sumMinor(participants.map((p) => p.amount)) !== r.amount)
    throw new Error('computeRefund: internal sum mismatch');
  return ok({ payers, participants });
}
