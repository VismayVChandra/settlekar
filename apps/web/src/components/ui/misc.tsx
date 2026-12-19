import type { LucideIcon } from 'lucide-react';
import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from '@/lib/cn';

/** Initials avatar. Colour comes from the name, so each person keeps the same colour everywhere. */
const AVATAR_TONES = [
  'bg-[#dcefe9] text-[#0f5f58] dark:bg-[#143633] dark:text-[#8fe0d4]',
  'bg-[#f6e6d3] text-[#8a4b10] dark:bg-[#3a2a15] dark:text-[#f2c28a]',
  'bg-[#e4e4f7] text-[#3b3b8f] dark:bg-[#24244a] dark:text-[#b9b9f5]',
  'bg-[#f5dfe6] text-[#8c2f4d] dark:bg-[#3b1d28] dark:text-[#f2a9c0]',
  'bg-[#e2efd9] text-[#3d6b1f] dark:bg-[#1f3315] dark:text-[#b4e095]',
];

export function Avatar({ name, size = 'md', className }: { name: string; size?: 'sm' | 'md' | 'lg'; className?: string }) {
  const initials = name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? '').join('') || '?';
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return (
    <span
      aria-hidden
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-full font-semibold ring-2 ring-surface',
        size === 'sm' && 'size-7 text-[11px]',
        size === 'md' && 'size-9 text-sm',
        size === 'lg' && 'size-14 text-lg',
        AVATAR_TONES[h % AVATAR_TONES.length],
        className,
      )}
    >
      {initials}
    </span>
  );
}

export function Badge({ tone = 'neutral', className, ...props }: HTMLAttributes<HTMLSpanElement> & { tone?: 'neutral' | 'accent' | 'owed' | 'owe' | 'danger' }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold',
        tone === 'neutral' && 'bg-surface-2 text-ink-muted',
        tone === 'accent' && 'bg-accent-soft text-accent',
        tone === 'owed' && 'bg-owed-soft text-owed',
        tone === 'owe' && 'bg-owe-soft text-owe',
        tone === 'danger' && 'bg-danger-soft text-danger',
        className,
      )}
      {...props}
    />
  );
}

/** Loading placeholder shaped like the real content. */
export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cn('animate-pulse rounded-lg bg-surface-2', className)} />;
}

/** One clear message, one clear action. */
export function EmptyState({
  icon: Icon,
  title,
  body,
  action,
  className,
}: {
  icon: LucideIcon;
  title: string;
  body: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('flex flex-col items-center px-6 py-10 text-center', className)}>
      <div className="relative mb-4">
        <div className="absolute inset-0 -z-0 scale-150 rounded-full bg-accent-soft blur-xl" aria-hidden />
        <div className="relative flex size-16 items-center justify-center rounded-2xl bg-accent-soft text-accent">
          <Icon className="size-8" aria-hidden />
        </div>
      </div>
      <h3 className="text-lg font-bold text-ink">{title}</h3>
      <p className="mt-1.5 max-w-xs text-sm leading-relaxed text-ink-muted">{body}</p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function PageHeader({ title, subtitle, action }: { title: string; subtitle?: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-5 flex items-end justify-between gap-4">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight text-ink">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-ink-muted">{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}
