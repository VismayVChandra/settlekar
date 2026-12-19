/** Money is always an integer count of minor units (paise for INR). Never a JS `number`. */
export type Minor = bigint;
export type MemberId = string;

export interface MemberAmount {
  memberId: MemberId;
  amount: Minor;
}

export type Result<T, E> = { ok: true; value: T } | { ok: false; errors: E[] };

export const ok = <T>(value: T): { ok: true; value: T } => ({ ok: true, value });
export const fail = <E>(errors: E[]): { ok: false; errors: E[] } => ({ ok: false, errors });

/** Thrown only for programmer errors (bad arguments that validation should have caught). */
export class MoneyError extends Error {
  override name = 'MoneyError';
}

export const sumMinor = (xs: readonly Minor[]): Minor => xs.reduce((a, b) => a + b, 0n);
