'use client';

import { forwardRef } from 'react';
import { Loader2 } from 'lucide-react';
import { cn } from '@/lib/cn';

type Variant = 'primary' | 'secondary' | 'ghost' | 'destructive';
type Size = 'sm' | 'md' | 'lg';

const VARIANT: Record<Variant, string> = {
  primary:
    'bg-accent text-fg-inverse font-medium hover:bg-accent-hover disabled:bg-accent/40 disabled:text-fg-inverse/60',
  secondary:
    'border border-line bg-transparent text-fg hover:bg-hover hover:border-line-strong disabled:text-fg-subtle',
  ghost: 'bg-transparent text-fg-muted hover:text-fg hover:bg-hover disabled:text-fg-subtle',
  destructive:
    'border border-negative/50 text-negative bg-transparent hover:bg-negative-muted disabled:opacity-50',
};

const SIZE: Record<Size, string> = {
  sm: 'h-8 px-3 text-[13px] rounded-md',
  md: 'h-10 px-4 text-sm rounded-md',
  lg: 'h-12 px-5 text-[15px] rounded-lg',
};

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
  /**
   * Why this button is disabled. Rendered as a native tooltip.
   *
   * A disabled control with no explanation is the single most common failure in
   * crypto UIs. If you are setting `disabled`, set this too.
   */
  disabledReason?: string;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'primary', size = 'md', loading, disabledReason, className, children, ...props },
  ref,
) {
  const isDisabled = props.disabled || loading;
  return (
    <button
      ref={ref}
      {...props}
      disabled={isDisabled}
      title={isDisabled && disabledReason ? disabledReason : props.title}
      aria-disabled={isDisabled}
      className={cn(
        'relative inline-flex items-center justify-center gap-2 transition-colors duration-100',
        'disabled:cursor-not-allowed',
        VARIANT[variant],
        SIZE[size],
        className,
      )}
    >
      {/* The label keeps its box while loading so the button never resizes. */}
      <span className={cn('inline-flex items-center gap-2', loading && 'invisible')}>
        {children}
      </span>
      {loading && <Loader2 className="absolute size-4 animate-spin" aria-hidden />}
      {loading && <span className="sr-only">Working…</span>}
    </button>
  );
});
