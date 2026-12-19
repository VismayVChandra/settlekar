import { sumMinor, type MemberAmount, type Minor } from './types.js';

export type PayerErrorCode = 'NO_PAYERS' | 'DUPLICATE_PAYER' | 'PAYER_NOT_POSITIVE' | 'PAYERS_SUM_MISMATCH';
export interface PayerError {
  code: PayerErrorCode;
  message: string;
  memberId?: string;
}

/** Multiple payers are independent of how the bill is shared; they only have to add up. */
export function validatePayers(total: Minor, payers: readonly MemberAmount[]): PayerError[] {
  if (payers.length === 0) return [{ code: 'NO_PAYERS', message: 'Pick who paid' }];
  const errors: PayerError[] = [];
  const seen = new Set<string>();
  for (const p of payers) {
    if (seen.has(p.memberId)) errors.push({ code: 'DUPLICATE_PAYER', message: 'Listed twice', memberId: p.memberId });
    seen.add(p.memberId);
    if (p.amount <= 0n) errors.push({ code: 'PAYER_NOT_POSITIVE', message: 'Paid amount must be greater than zero', memberId: p.memberId });
  }
  const s = sumMinor(payers.map((p) => p.amount));
  if (errors.length === 0 && s !== total)
    errors.push({ code: 'PAYERS_SUM_MISMATCH', message: `Payments add up to ${s}, expected ${total}` });
  return errors;
}
