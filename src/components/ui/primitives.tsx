'use client';

import { useCallback, useId, useState } from 'react';
import { Check, Copy, ExternalLink, Info } from 'lucide-react';
import { cn } from '@/lib/cn';
import { truncateMiddle } from '@/lib/format';

/* ── Card ─────────────────────────────────────────────────────────────── */

/**
 * Cards carry weight, and the weight is the point.
 *
 * A page where every card is the same rectangle asks the reader to work out
 * what matters. `primary` marks the one card a page exists for — the deposit
 * panel, the write form, the balance — with an accent border and a soft lift.
 * `muted` recedes: reference material a reader checks once and then ignores.
 * Default sits between them. One `primary` per view, never two.
 */
export type CardTone = 'default' | 'primary' | 'muted';

const CARD_TONE: Record<CardTone, string> = {
  default: 'bg-surface border-line',
  primary:
    'bg-surface border-accent/35 shadow-[0_20px_44px_-28px_rgb(77_162_255/0.55)]',
  muted: 'bg-surface/55 border-line-subtle',
};

export function Card({
  tone = 'default',
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLDivElement> & { tone?: CardTone }) {
  return (
    <div
      {...props}
      className={cn('relative rounded-lg border', CARD_TONE[tone], className)}
    >
      {children}
    </div>
  );
}

/**
 * The icon tile beside a card title.
 *
 * This is the app's main source of colour. Each card gets a tint that says
 * something true about it — accent for the Sui side, `btc` for the Bitcoin
 * side, positive for income, warning for anything with a deadline — so a
 * reader scanning a column of cards can tell them apart before reading a word.
 */
export type IconTone = 'accent' | 'positive' | 'warning' | 'negative' | 'btc' | 'neutral';

const ICON_TONE: Record<IconTone, string> = {
  accent: 'bg-accent-muted text-accent',
  positive: 'bg-positive-muted text-positive',
  warning: 'bg-warning-muted text-warning',
  negative: 'bg-negative-muted text-negative',
  btc: 'bg-btc-muted text-btc',
  neutral: 'bg-surface-2 text-fg-muted',
};

export function CardHeader({
  title,
  description,
  action,
  icon,
  tone = 'neutral',
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  action?: React.ReactNode;
  icon?: React.ReactNode;
  tone?: IconTone;
}) {
  return (
    <div className="border-line-subtle flex items-start justify-between gap-4 border-b px-5 py-4">
      <div className="flex min-w-0 items-start gap-3">
        {icon && (
          <span
            aria-hidden
            className={cn(
              'mt-px flex size-7 shrink-0 items-center justify-center rounded-md',
              ICON_TONE[tone],
            )}
          >
            {icon}
          </span>
        )}
        <div className="min-w-0">
          <h2 className="text-[16px] leading-6 font-semibold tracking-tight">{title}</h2>
          {description && (
            <p className="text-fg-muted mt-1 text-[13px] leading-5">{description}</p>
          )}
        </div>
      </div>
      {action}
    </div>
  );
}

/* ── Page heading ─────────────────────────────────────────────────────── */

/**
 * A page title with a coloured kicker above it.
 *
 * The kicker is the only heading-level colour in the app. It names the surface
 * in three words so the title itself can stay a plain, high-contrast figure.
 */
export function PageHeading({
  eyebrow,
  eyebrowTone = 'accent',
  title,
  description,
  action,
  children,
}: {
  eyebrow: string;
  eyebrowTone?: 'accent' | 'btc' | 'positive';
  title: string;
  description?: React.ReactNode;
  action?: React.ReactNode;
  children?: React.ReactNode;
}) {
  const toneClass =
    eyebrowTone === 'btc'
      ? 'text-btc'
      : eyebrowTone === 'positive'
        ? 'text-positive'
        : 'text-accent';

  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <p className={cn('eyebrow', toneClass)}>{eyebrow}</p>
        <h1 className="mt-1.5 text-[28px] leading-[34px] font-semibold tracking-tight">{title}</h1>
        {description && (
          <p className="text-fg-muted mt-1.5 max-w-2xl text-[14px] leading-5">{description}</p>
        )}
        {children}
      </div>
      {action}
    </header>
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
      {copied ? <Check className="size-3.5 text-positive" /> : <Copy className="size-3.5" />}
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
        className={cn('tnum text-[12px]', tone === 'btc' ? 'text-btc' : 'text-fg-muted')}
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

/* A hairline ring in the pill's own colour. On a dark surface a 12% tint alone
   has almost no edge, which left the pills reading as coloured text rather than
   as objects. */
const TONE: Record<Tone, string> = {
  pending: 'bg-warning-muted text-warning ring-warning/25',
  active: 'bg-accent-muted text-accent ring-accent/30',
  success: 'bg-positive-muted text-positive ring-positive/25',
  danger: 'bg-negative-muted text-negative ring-negative/25',
  neutral: 'bg-hover text-fg-subtle ring-line',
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
        'inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[12px] font-medium whitespace-nowrap ring-1 ring-inset',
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
          'flex items-center gap-1.5 text-[13px] text-balance',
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
  tone = 'accent',
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
  tone?: IconTone;
}) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
      <div
        className={cn(
          'mb-3 flex size-10 items-center justify-center rounded-full ring-1 ring-inset ring-current/15',
          ICON_TONE[tone],
        )}
      >
        {icon}
      </div>
      <p className="text-fg text-sm font-medium">{title}</p>
      <p className="text-fg-muted mt-1 max-w-xs text-[13px] leading-5">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
