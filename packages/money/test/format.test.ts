import { describe, expect, it } from 'vitest';
import { formatMinor, parseAmount, parsePercent, toDecimalString } from '../src/index.js';

const val = <T>(r: { ok: true; value: T } | { ok: false }) => (r.ok ? r.value : undefined);
const code = (r: { ok: boolean; errors?: { code: string }[] }) => (r.ok ? 'OK' : r.errors![0]!.code);

describe('parseAmount', () => {
  it.each([
    ['400', 40000n],
    ['1,250.5', 125050n],
    ['₹ 40', 4000n],
    ['0.75', 75n],
    ['.5', 50n],
    ['12.', 1200n],
  ])('%s → %s paise', (input, expected) => expect(val(parseAmount(input))).toBe(expected));

  it.each([
    ['', 'EMPTY'],
    ['abc', 'INVALID'],
    ['1.234', 'TOO_MANY_DECIMALS'],
    ['-5', 'NEGATIVE'],
    ['1e5', 'INVALID'],
    ['99999999999', 'TOO_LARGE'],
  ])('%s is rejected with %s', (input, c) => expect(code(parseAmount(input))).toBe(c));

  it('respects zero-decimal currencies', () => {
    expect(val(parseAmount('500', 'JPY'))).toBe(500n);
    expect(code(parseAmount('500.5', 'JPY'))).toBe('TOO_MANY_DECIMALS');
  });
});

describe('parsePercent', () => {
  it('33.33% → 3333 bps', () => expect(val(parsePercent('33.33%'))).toBe(3333n));
  it('rejects > 100%', () => expect(code(parsePercent('100.01'))).toBe('TOO_LARGE'));
});

describe('format', () => {
  it('Indian digit grouping', () => {
    expect(formatMinor(10000000n)).toBe('₹1,00,000');
    expect(formatMinor(12345678n)).toBe('₹1,23,456.78');
    expect(formatMinor(5n)).toBe('₹0.05');
  });
  it('keeps decimals on request and handles negatives exactly', () => {
    expect(formatMinor(10000n, 'INR', { trimZeroDecimals: false })).toBe('₹100.00');
    expect(formatMinor(-20000n)).toBe('-₹200');
    expect(toDecimalString(900719925474099312n)).toBe('9007199254740993.12'); // beyond 2^53, no loss
  });
});
