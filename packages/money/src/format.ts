import { fail, ok, type Minor, type Result } from './types.js';

/** Minor-unit exponent per ISO 4217 currency (INR = 2). */
const EXPONENT: Record<string, number> = { JPY: 0, KRW: 0, VND: 0, BHD: 3, KWD: 3, OMR: 3, JOD: 3, TND: 3 };
export const currencyExponent = (currency: string): number => EXPONENT[currency.toUpperCase()] ?? 2;

export type ParseError = { code: 'EMPTY' | 'INVALID' | 'TOO_MANY_DECIMALS' | 'NEGATIVE' | 'TOO_LARGE'; message: string };

/** Largest amount accepted from a form: ₹1,00,00,00,000.00 (1 billion major units). */
const MAX_MAJOR = 1_000_000_000n;

/**
 * Parse what a user typed ("1,250.5", "₹ 40", "0.75") into minor units. Rejects more decimals
 * than the currency has, so nothing is ever silently rounded.
 */
export function parseAmount(input: string, currency = 'INR'): Result<Minor, ParseError> {
  const exp = currencyExponent(currency);
  const s = input.replace(/[\s,₹]/g, '').replace(/^\+/, '');
  if (s === '') return fail([{ code: 'EMPTY', message: 'Enter an amount' }]);
  if (s.startsWith('-')) return fail([{ code: 'NEGATIVE', message: 'Amount cannot be negative' }]);
  const m = /^(\d*)(?:\.(\d*))?$/.exec(s);
  if (!m || (m[1] === '' && (m[2] ?? '') === '')) return fail([{ code: 'INVALID', message: 'Not a valid amount' }]);
  const whole = m[1] || '0';
  const frac = m[2] ?? '';
  if (frac.length > exp)
    return fail([{ code: 'TOO_MANY_DECIMALS', message: exp === 0 ? 'No decimals allowed' : `At most ${exp} decimal places` }]);
  const major = BigInt(whole);
  if (major > MAX_MAJOR) return fail([{ code: 'TOO_LARGE', message: 'Amount is too large' }]);
  return ok(major * 10n ** BigInt(exp) + BigInt((frac || '0').padEnd(exp, '0') || '0'));
}

/** Parse "33.33" (percent) into basis points (3333). Two decimals max. */
export function parsePercent(input: string): Result<bigint, ParseError> {
  const r = parseAmount(input.replace(/%$/, ''), 'XXX'); // exponent 2
  if (!r.ok) return r;
  if (r.value > 10_000n) return fail([{ code: 'TOO_LARGE', message: 'Cannot exceed 100%' }]);
  return r;
}

/** Minor units to an exact decimal string: 12345n -> "123.45", -5n -> "-0.05". */
export function toDecimalString(amount: Minor, currency = 'INR'): string {
  const exp = currencyExponent(currency);
  const neg = amount < 0n;
  const a = neg ? -amount : amount;
  const unit = 10n ** BigInt(exp);
  const major = (a / unit).toString();
  const frac = exp ? '.' + (a % unit).toString().padStart(exp, '0') : '';
  return (neg ? '-' : '') + major + frac;
}

export interface FormatOptions {
  locale?: string;
  /** Hide ".00" when the amount is whole (₹1,00,000 instead of ₹1,00,000.00). Default true. */
  trimZeroDecimals?: boolean;
  signDisplay?: 'auto' | 'always' | 'never' | 'exceptZero';
}

/**
 * Format with Indian digit grouping by default (₹1,00,000). Uses Intl's exact decimal-string
 * input, so no value is ever routed through a lossy JS number.
 */
export function formatMinor(amount: Minor, currency = 'INR', opts: FormatOptions = {}): string {
  const exp = currencyExponent(currency);
  const whole = amount % 10n ** BigInt(exp) === 0n;
  const digits = opts.trimZeroDecimals !== false && whole ? 0 : exp;
  const nf = new Intl.NumberFormat(opts.locale ?? 'en-IN', {
    style: 'currency',
    currency,
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
    signDisplay: opts.signDisplay ?? 'auto',
  });
  // Intl.NumberFormat v3 accepts decimal strings exactly; the TS lib types lag behind.
  return nf.format(toDecimalString(amount, currency) as unknown as number);
}
