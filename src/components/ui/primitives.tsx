'use client';

import { useCallback, useId, useState } from 'react';
import { Check, Copy, ExternalLink, Info } from 'lucide-react';
import { cn } from '@/lib/cn';
import { truncateMiddle } from '@/lib/format';

/* ── Card ─────────────────────────────────────────────────────────────── */

export function Card({
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      {...props}
      className={cn('bg-surface border-line rounded-lg border', className)}
    >
      {children}
    </div>
  );
}

export function CardHeader({
  title,
  description,
  action,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <div className="border-line-subtle flex items-start justify-between gap-4 border-b px-5 py-4">
      <div className="min-w-0">
        <h2 className="text-[16px] leading-6 font-semibold">{title}</h2>
        {description && <p className="text-fg-muted mt-1 text-[13px] leading-5">{description}</p>}
      </div>
      {action}
    </div>
  );
}

/* ── Copy button ──────────────────────────────────────────────────────── */

export function CopyButton({
  value,
  label = 'Copy',
  className,
}: {
  value: string;
  label?: string;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);

  const copy = useCallback(() => {
    // Always copies the FULL value, never the truncated display form.
    void navigator.clipboard.writeText(value).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    });
  }, [value]);

  return (
    <button
      type="button"
      onClick={copy}
      aria-label={copied ? 'Copied' : label}
      className={cn(
        'text-fg-subtle hover:text-fg hover:bg-hover inline-flex size-6 shrink-0 items-center justify-center rounded transition-colors',
        className,
      )}
    >
      {copied ? <Check className="size-3.5 text-[--color-positive]" /> : <Copy className="size-3.5" />}
    </button>
  );
}

/* ── Address / digest chip ────────────────────────────────────────────── */

export function AddressChip({
  value,
  href,
  lead = 6,
  tail = 4,
  tone = 'default',
  className,
}: {
  value: string;
  href?: string;
  lead?: number;
  tail?: number;
  /** `btc` renders in Bitcoin orange. Only for Bitcoin-side identifiers. */
  tone?: 'default' | 'btc';
  className?: string;
}) {
  const short = truncateMiddle(value, lead, tail);
  return (
    <span className={cn('inline-flex items-center gap-1', className)}>
      <span
        title={value}
        className={cn('tnum text-[12px]', tone === 'btc' ? 'text-[--color-btc]' : 'text-fg-muted')}
      >
        {short}
      </span>
      <CopyButton value={value} label="Copy full value" />
      {href && (
        <a
          href={href}
          target="_blank"
          rel="noreferrer noopener"
          aria-label="Open in explorer"
          className="text-fg-subtle hover:text-accent inline-flex size-6 items-center justify-center rounded transition-colors"
        >
          <ExternalLink className="size-3.5" />
        </a>
      )}
    </span>
  );
}

/* ── Status pill ──────────────────────────────────────────────────────── */

export type Tone = 'pending' | 'active' | 'success' | 'danger' | 'neutral';

const TONE: Record<Tone, string> = {
  pending: 'bg-warning-muted text-[--color-warning]',
  active: 'bg-accent-muted text-accent',
  success: 'bg-positive-muted text-[--color-positive]',
  danger: 'bg-negative-muted text-[--color-negative]',
  neutral: 'bg-hover text-fg-subtle',
};

export function StatusPill({
  tone,
  children,
  pulse,
}: {
  tone: Tone;
  children: React.ReactNode;
  pulse?: boolean;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[12px] font-medium whitespace-nowrap',
        TONE[tone],
      )}
    >
      <span
        aria-hidden
        className={cn('size-1.5 rounded-full bg-current', pulse && 'pulse-dot')}
      />
      {children}
    </span>
  );
}

/* ── Info tooltip ─────────────────────────────────────────────────────── */

export function InfoHint({ children }: { children: string }) {
  /**
   * A real button, not a tabIndex'd icon. Screen readers announce it, keyboard
   * users can reach it, and the description is wired through aria-describedby
   * rather than relying on a hover state nobody without a mouse can trigger.
   */
  const id = useId();
  return (
    <span className="group relative inline-flex align-middle">
      <button
        type="button"
        aria-label="More information"
        aria-describedby={id}
        className="text-fg-subtle hover:text-fg-muted inline-flex cursor-help items-center rounded"
      >
        <Info className="size-3.5" />
      </button>
      <span
        id={id}
        role="tooltip"
        className="border-line bg-surface-2 text-fg-muted pointer-events-none absolute bottom-full left-1/2 z-50 mb-1.5 w-56 -translate-x-1/2 rounded-md border p-2 text-[12px] leading-4 opacity-0 shadow-lg transition-opacity group-hover:opacity-100 group-focus-within:opacity-100"
      >
        {children}
      </span>
    </span>
  );
}

/* ── Field rows (label / value pairs) ─────────────────────────────────── */

export function FieldRow({
  label,
  hint,
  children,
  emphasis,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
  emphasis?: boolean;
}) {
  return (
    <div
      className={cn(
        'flex items-center justify-between gap-4 py-2',
        emphasis && 'border-line-subtle mt-1 border-t pt-3',
      )}
    >
      <span
        className={cn(
          'flex items-center gap-1.5 text-[13px]',
          emphasis ? 'text-fg font-medium' : 'text-fg-muted',
        )}
      >
        {label}
        {hint && <InfoHint>{hint}</InfoHint>}
      </span>
      <span className={cn(emphasis && 'font-medium')}>{children}</span>
    </div>
  );
}

/* ── Skeleton ─────────────────────────────────────────────────────────── */

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn('skeleton rounded', className)} aria-hidden />;
}

/* ── Empty state ──────────────────────────────────────────────────────── */

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
      <div className="bg-surface-2 text-fg-subtle mb-3 flex size-10 items-center justify-center rounded-full">
        {icon}
      </div>
      <p className="text-fg text-sm font-medium">{title}</p>
      <p className="text-fg-muted mt-1 max-w-xs text-[13px] leading-5">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
