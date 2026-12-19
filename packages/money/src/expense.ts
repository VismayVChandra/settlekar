import { validatePayers, type PayerError } from './payers.js';
import { computeShares, type Share, type SplitError, type SplitSpec } from './split.js';
import { fail, ok, type MemberAmount, type Minor, type Result } from './types.js';

export interface ExpenseDraft {
  total: Minor;
  payers: MemberAmount[];
  split: SplitSpec;
  /** client_request_id of the expense: identical on client preview and server. */
  seed: string;
}

export interface BuiltExpense {
  total: Minor;
  splitMethod: SplitSpec['method'];
  payers: MemberAmount[];
  participants: Share[];
}

export type ExpenseError = SplitError | PayerError;

/** The single entry point the UI preview and the server both call. */
export function buildExpense(d: ExpenseDraft): Result<BuiltExpense, ExpenseError> {
  const payerErrors = validatePayers(d.total, d.payers);
  const shares = computeShares(d.total, d.split, d.seed);
  const errors: ExpenseError[] = [...payerErrors, ...(shares.ok ? [] : shares.errors)];
  if (errors.length || !shares.ok) return fail(errors);
  return ok({ total: d.total, splitMethod: d.split.method, payers: d.payers, participants: shares.value });
}
