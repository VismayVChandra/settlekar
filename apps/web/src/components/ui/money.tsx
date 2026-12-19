import { formatMinor } from '@settlekar/money';
import { ArrowDownLeft, ArrowUpRight } from 'lucide-react';
import { cn } from '@/lib/cn';

/** A plain amount: tabular, Indian grouping, exact (bigint, never a float). */
export function Money({ minor, currency = 'INR', className }: { minor: bigint; currency?: string; className?: string }) {
  return <span className={cn('tabular', className)}>{formatMinor(minor, currency)}</span>;
}

/**
 * A balance from the viewer's point of view. Positive = you're owed, negative = you owe.
 * Meaning is carried by words and an icon as well as colour (accessible without colour).
 */
export function Balance({
  minor,
  currency = 'INR',
  size = 'md',
  className,
}: {
  minor: bigint;
  currency?: string;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}) {
  const abs = minor < 0n ? -minor : minor;
  const tone = minor > 0n ? 'owed' : minor < 0n ? 'owe' : 'settled';
  const label = tone === 'owed' ? 'You’re owed' : tone === 'owe' ? 'You owe' : 'All settled';
  const Icon = tone === 'owed' ? ArrowDownLeft : ArrowUpRight;
  return (
    <span
      className={cn(
        'inline-flex items-baseline gap-1.5',
        tone === 'owed' && 'text-owed',
        tone === 'owe' && 'text-owe',
        tone === 'settled' && 'text-ink-muted',
        className,
      )}
    >
      <span className={cn('font-medium', size === 'sm' ? 'text-xs' : 'text-sm')}>{label}</span>
      {tone !== 'settled' && (
        <span className="inline-flex items-center gap-0.5">
          <Icon aria-hidden className={size === 'lg' ? 'size-5' : 'size-4'} />
          <span className={cn('tabular font-bold', size === 'lg' ? 'text-2xl' : size === 'md' ? 'text-base' : 'text-sm')}>
            {formatMinor(abs, currency)}
          </span>
        </span>
      )}
    </span>
  );
}
