'use client';

import { cn } from '@/lib/cn';
import { formatPercent, formatUsd, usdToFixed } from '@/lib/format';
import { Skeleton } from '@/components/ui/primitives';
import type { OrderBookSnapshot } from '@/hooks/use-deepbook';

/**
 * A DeepBook level-2 book, rendered as a book rather than as a table of
 * numbers: asks descending into the spread from above, bids below, depth bars
 * scaled to the largest resting size on either side.
 *
 * The empty and one-sided states are designed, not incidental. On testnet a
 * new pool will spend most of its life one-sided, and a book component that
 * only looks right when it is two-sided will look broken exactly when a judge
 * is watching.
 */
export function OrderBook({
  book,
  isLoading,
  quoteSymbol = 'DBUSDC',
}: {
  book: OrderBookSnapshot | undefined;
  isLoading: boolean;
  quoteSymbol?: string;
}) {
  if (isLoading) {
    return (
      <div className="space-y-1 px-5 py-4">
        {Array.from({ length: 9 }, (_, i) => (
          <Skeleton key={i} className="h-5 w-full" />
        ))}
      </div>
    );
  }

  const bids = book?.bids ?? [];
  const asks = book?.asks ?? [];
  const maxSize = Math.max(1e-9, ...bids.map((l) => l.quantity), ...asks.map((l) => l.quantity));

  if (bids.length === 0 && asks.length === 0) {
    return (
      <div className="px-5 py-10 text-center">
        <p className="text-fg text-[13px] font-medium">No resting orders</p>
        <p className="text-fg-muted mx-auto mt-1 max-w-xs text-[12px] leading-5">
          Nobody is quoting this series yet. Write a call and place the first ask, or run the
          market-maker script to seed both sides.
        </p>
      </div>
    );
  }

  return (
    <div className="px-3 py-2">
      <div className="text-fg-subtle grid grid-cols-3 gap-2 px-2 pb-1.5 text-[11px]">
        <span>Price ({quoteSymbol})</span>
        <span className="text-right">Size</span>
        <span className="text-right">Total</span>
      </div>

      <Side levels={[...asks].reverse()} side="ask" maxSize={maxSize} />

      <div className="border-line-subtle my-1.5 flex items-baseline justify-between border-y px-2 py-2">
        {book?.mid !== null && book?.mid !== undefined ? (
          <>
            <span className="tnum text-fg text-[15px]">{formatUsd(usdToFixed(book.mid))}</span>
            <span className="text-fg-subtle text-[11px]">
              spread{' '}
              <span className="tnum text-fg-muted">
                {book.spread === null ? '—' : formatUsd(usdToFixed(book.spread))}
              </span>
            </span>
          </>
        ) : (
          <span className="text-fg-subtle text-[12px]">
            One-sided book — no mid price
          </span>
        )}
      </div>

      <Side levels={bids} side="bid" maxSize={maxSize} />
    </div>
  );
}

function Side({
  levels,
  side,
  maxSize,
}: {
  levels: { price: number; quantity: number }[];
  side: 'bid' | 'ask';
  maxSize: number;
}) {
  if (levels.length === 0) {
    return (
      <p className="text-fg-subtle px-2 py-3 text-[12px]">
        No {side === 'bid' ? 'bids' : 'asks'}
      </p>
    );
  }

  let running = 0;

  return (
    <ul>
      {levels.map((level, index) => {
        running += level.quantity;
        const width = Math.min(100, (level.quantity / maxSize) * 100);
        return (
          <li
            key={`${side}-${level.price}-${index}`}
            className="relative grid grid-cols-3 gap-2 px-2 py-[3px]"
          >
            <span
              aria-hidden
              className={cn(
                'absolute inset-y-0 right-0 rounded-sm',
                side === 'bid' ? 'bg-positive-muted' : 'bg-negative-muted',
              )}
              style={{ width: `${width}%` }}
            />
            {/* The sign prefix carries the side, so the colour is never doing
                the work on its own. */}
            <span
              className={cn(
                'tnum relative text-[12px]',
                side === 'bid' ? 'text-[--color-positive]' : 'text-[--color-negative]',
              )}
            >
              {side === 'bid' ? '+' : '−'}
              {formatUsd(usdToFixed(level.price)).replace('$', '')}
            </span>
            <span className="tnum text-fg-muted relative text-right text-[12px]">
              {level.quantity.toFixed(4)}
            </span>
            <span className="tnum text-fg-subtle relative text-right text-[12px]">
              {running.toFixed(4)}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/** The book's opinion, expressed as volatility rather than as a dollar figure. */
export function ImpliedVolLine({ impliedVol }: { impliedVol: number | null }) {
  return (
    <p className="border-line-subtle text-fg-subtle border-t px-5 py-3 text-[12px] leading-4">
      {impliedVol === null ? (
        <>No two-sided quote, so the book is not pricing a volatility yet.</>
      ) : (
        <>
          At the current mid the book is pricing{' '}
          <span className="tnum text-fg-muted">{formatPercent(impliedVol, { dp: 1 })}</span>{' '}
          annualised volatility.
        </>
      )}
    </p>
  );
}
