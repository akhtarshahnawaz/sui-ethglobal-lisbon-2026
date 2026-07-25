import { cn } from '@/lib/cn';
import { satsToParts, formatSui } from '@/lib/format';

/**
 * The only component that renders a monetary figure.
 *
 * Trailing zeros are rendered but dimmed, so 0.0425 reads as 0.0425 while still
 * occupying the full eight-decimal width. The column never reflows when the
 * value updates, which is the whole point.
 */

type Size = 'sm' | 'md' | 'lg' | 'xl';

const SIZE: Record<Size, string> = {
  sm: 'text-[12px] leading-4',
  md: 'text-[15px] leading-[22px]',
  lg: 'text-[20px] leading-7',
  xl: 'text-[32px] leading-10',
};

export function Amount({
  sats,
  unit = 'hBTC',
  size = 'md',
  className,
  dimZeros = true,
  showPlus = false,
}: {
  sats: bigint;
  unit?: 'hBTC' | 'BTC' | null;
  size?: Size;
  className?: string;
  dimZeros?: boolean;
  showPlus?: boolean;
}) {
  const { int, frac, significantFracLength, neg } = satsToParts(sats);
  const significant = frac.slice(0, significantFracLength);
  const zeros = frac.slice(significantFracLength);

  return (
    <span className={cn('tnum whitespace-nowrap', SIZE[size], className)}>
      {neg ? '-' : showPlus && sats > 0n ? '+' : null}
      {int}.<span>{significant}</span>
      {zeros.length > 0 && (
        <span className={dimZeros ? 'text-fg-subtle' : undefined}>{zeros}</span>
      )}
      {unit && <span className="text-fg-muted ml-1 text-[0.85em]">{unit}</span>}
    </span>
  );
}

/** Gas and other SUI-denominated figures. */
export function SuiAmount({
  mist,
  size = 'md',
  className,
}: {
  mist: bigint;
  size?: Size;
  className?: string;
}) {
  return (
    <span className={cn('tnum whitespace-nowrap', SIZE[size], className)}>
      {formatSui(mist)}
      <span className="text-fg-muted ml-1 text-[0.85em]">SUI</span>
    </span>
  );
}

/** Placeholder for a value we genuinely do not know yet. */
export function UnknownAmount({ size = 'md' }: { size?: Size }) {
  return <span className={cn('tnum text-fg-subtle', SIZE[size])}>—</span>;
}
