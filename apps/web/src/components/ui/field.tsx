import { useId, type InputHTMLAttributes, type ReactNode } from 'react';
import { cn } from '@/lib/cn';

/** Styled input. Error styling follows the standard `aria-invalid` attribute (set by Field). */
export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  const invalid = props['aria-invalid'] === true || props['aria-invalid'] === 'true';
  return (
    <input
      className={cn(
        'h-12 w-full rounded-control border bg-surface px-3.5 text-[15px] text-ink placeholder:text-ink-faint transition-colors duration-150',
        'focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/25',
        invalid ? 'border-danger' : 'border-border',
        className,
      )}
      {...props}
    />
  );
}

/**
 * A labelled control with hint and error text wired up for screen readers. The props it hands to
 * its child are all real DOM attributes, so they can be spread onto <input>, <select> or <textarea>.
 */
export function Field({
  label,
  hint,
  error,
  children,
}: {
  label: string;
  hint?: ReactNode;
  error?: string | undefined;
  children: (props: { id: string; 'aria-describedby'?: string; 'aria-invalid'?: true }) => ReactNode;
}) {
  const id = useId();
  const describedBy = error ? `${id}-error` : hint ? `${id}-hint` : undefined;
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-medium text-ink">
        {label}
      </label>
      {children({ id, ...(describedBy ? { 'aria-describedby': describedBy } : {}), ...(error ? { 'aria-invalid': true as const } : {}) })}
      {error ? (
        <p id={`${id}-error`} role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="text-sm text-ink-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
