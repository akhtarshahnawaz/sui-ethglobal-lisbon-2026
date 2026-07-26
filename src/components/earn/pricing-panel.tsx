'use client';

/**
 * The payoff curve and the volatility assumption that shapes it.
 *
 * These were in different cards, which made the slider look inert: it lived in
 * the write form, where it changed nothing, while the two things it actually
 * moves — the reference premium and the break-even — were elsewhere on the
 * page. Putting the control next to its effect is the whole point of a slider.
 *
 * The copy says plainly that this is an assumption and not a contract term,
 * because a number a user can drag looks like a number a user can set.
 */

import { useMemo } from 'react';
import { ChartSpline } from 'lucide-react';
import { PayoffDiagram } from '@/components/earn/payoff-diagram';
import { cn } from '@/lib/cn';
import { Card, CardHeader, FieldRow, InfoHint } from '@/components/ui/primitives';
import { formatPercent, formatUsd, usdToFixed } from '@/lib/format';
import { fixedToUsd } from '@/lib/format';
import {
  blackScholes,
  coveredCallBreakEven,
  timeToExpiryYears,
} from '@/lib/pricing/black-scholes';

export function PricingPanel({
  symbol,
  strikeUsd,
  expiryMs,
  spotUsd,
  volatility,
  onVolatilityChange,
  nowMs,
}: {
  symbol: string;
  strikeUsd: bigint;
  expiryMs: number;
  spotUsd: bigint | null;
  volatility: number;
  onVolatilityChange: (value: number) => void;
  nowMs: number;
}) {
  const quote = useMemo(() => {
    if (spotUsd === null || spotUsd <= 0n) return null;
    return blackScholes({
      spot: fixedToUsd(spotUsd),
      strike: fixedToUsd(strikeUsd),
      timeYears: timeToExpiryYears(expiryMs, nowMs),
      volatility,
    });
  }, [spotUsd, strikeUsd, expiryMs, nowMs, volatility]);

  const strike = fixedToUsd(strikeUsd);
  const premium = quote?.call ?? 0;
  const breakEven = quote === null ? null : coveredCallBreakEven(strike, premium);

  return (
    <Card>
      <CardHeader
        icon={<ChartSpline className="size-4" />}
        tone="warning"
        title="Payoff and pricing"
        description={`Per 1 hBTC of collateral in ${symbol}.`}
      />

      <div className="px-5 pt-4">
        <PayoffDiagram spotUsd={spotUsd} strikeUsd={strikeUsd} premiumUsd={Math.max(0, premium)} />
      </div>

      <div className="border-line-subtle mt-4 border-t px-5 py-4">
        <div className="flex items-baseline justify-between">
          <label htmlFor="pricing-iv" className="text-fg-muted flex items-center gap-1.5 text-[13px] font-medium">
            Assumed volatility
            <InfoHint>
              Annualised volatility fed into the Black–Scholes reference price. It moves the
              reference premium, the break-even and this curve. It is not part of the contract and
              nothing on chain reads it.
            </InfoHint>
          </label>
          <span className="tnum text-fg text-[15px]">{formatPercent(volatility, { dp: 0 })}</span>
        </div>

        <input
          id="pricing-iv"
          type="range"
          min={10}
          max={150}
          step={5}
          value={Math.round(volatility * 100)}
          onChange={(event) => onVolatilityChange(Number(event.target.value) / 100)}
          className="accent-accent mt-2.5 w-full"
        />

        <p className="text-fg-subtle mt-1.5 text-[12px] leading-4">
          How much you expect Bitcoin to move. Drag it to see what the option would be worth under
          a calmer or wilder market — the curve and the reference premium follow.
        </p>
      </div>

      <div className="border-line-subtle border-t px-5 py-2">
        <FieldRow
          label="Reference premium"
          hint="Black–Scholes at the volatility above, per 1 hBTC. The order book sets the real price."
        >
          <span
            className={cn('tnum text-[15px]', premium > 0 && 'text-positive')}
          >
            {quote === null ? '—' : formatUsd(usdToFixed(premium))}
          </span>
        </FieldRow>
        <FieldRow
          label="Break-even"
          hint="Above this settlement price you would have done better simply holding the hBTC."
        >
          <span className="tnum text-[15px]">
            {breakEven === null ? '—' : formatUsd(usdToFixed(breakEven))}
          </span>
        </FieldRow>
        <FieldRow
          label="Chance of assignment"
          hint="Black–Scholes delta — the probability the option finishes above the strike and costs you part of the collateral."
        >
          {/* Assignment is the risk on this card. Above a coin flip it stops
              being a footnote, and the colour says so alongside the figure. */}
          <span
            className={cn(
              'tnum text-[15px]',
              quote !== null && quote.delta >= 0.5 && 'text-warning',
            )}
          >
            {quote === null ? '—' : formatPercent(quote.delta, { dp: 0 })}
          </span>
        </FieldRow>
      </div>
    </Card>
  );
}
