'use client';

import { useId, useMemo } from 'react';
import { formatUsd, formatUsdCompact, usdToFixed } from '@/lib/format';
import { coveredCallBreakEven, coveredCallPayoff } from '@/lib/pricing/black-scholes';

/**
 * The covered call's payoff at settlement, per hBTC.
 *
 * Hand-rolled SVG rather than a charting library: the shape is two straight
 * lines and a kink, and the two reference lines that matter — break-even and
 * the strike — have to sit exactly on the geometry rather than near it. A
 * generic chart library would get the curve right and the annotations
 * approximately right, which on a page about capped upside is the wrong way
 * round.
 *
 * Both series are plotted: holding hBTC outright, and the covered call. The
 * comparison is the whole argument, and showing the call alone would hide the
 * trade-off the writer is actually making.
 */

const W = 520;
const H = 240;
const PAD = { top: 16, right: 16, bottom: 28, left: 52 };

export function PayoffDiagram({
  spotUsd,
  strikeUsd,
  premiumUsd,
  className,
}: {
  /** Current spot, 2-dp fixed point. */
  spotUsd: bigint | null;
  /** Strike, 2-dp fixed point. */
  strikeUsd: bigint;
  /** Premium per 1 hBTC in dollars. Zero is a valid state — no quote yet. */
  premiumUsd: number;
  className?: string;
}) {
  const gradientId = useId();

  const geometry = useMemo(() => {
    const strike = Number(strikeUsd) / 100;
    const spot = spotUsd ? Number(spotUsd) / 100 : strike;
    const breakEven = coveredCallBreakEven(strike, premiumUsd);

    // Frame the x-axis around the strike so the kink is never at the edge.
    const centre = Math.max(strike, spot);
    const lo = Math.max(centre * 0.7, 0);
    const hi = centre * 1.3;

    const points = 121;
    const settlements = Array.from({ length: points }, (_, i) => lo + ((hi - lo) * i) / (points - 1));

    const call = settlements.map((s) => coveredCallPayoff({ settlement: s, strike, premium: premiumUsd }));
    const hold = settlements;

    const yLo = Math.min(...call, ...hold);
    const yHi = Math.max(...call, ...hold);
    const yPad = (yHi - yLo) * 0.08 || 1;

    const x = (value: number) =>
      PAD.left + ((value - lo) / (hi - lo)) * (W - PAD.left - PAD.right);
    const y = (value: number) =>
      H -
      PAD.bottom -
      ((value - (yLo - yPad)) / (yHi + yPad - (yLo - yPad))) * (H - PAD.top - PAD.bottom);

    const path = (values: number[]) =>
      values.map((value, i) => `${i === 0 ? 'M' : 'L'} ${x(settlements[i]!).toFixed(2)} ${y(value).toFixed(2)}`).join(' ');

    return {
      strike,
      spot,
      breakEven,
      lo,
      hi,
      x,
      y,
      callPath: path(call),
      holdPath: path(hold),
      // Area under the call payoff, for the fill.
      callArea: `${path(call)} L ${x(hi).toFixed(2)} ${(H - PAD.bottom).toFixed(2)} L ${x(lo).toFixed(2)} ${(H - PAD.bottom).toFixed(2)} Z`,
      ticks: [lo, lo + (hi - lo) / 2, hi],
      yTicks: [yLo, (yLo + yHi) / 2, yHi],
    };
  }, [spotUsd, strikeUsd, premiumUsd]);

  const capped = geometry.strike + premiumUsd;

  return (
    <div className={className}>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="h-auto w-full"
        role="img"
        aria-label={`Covered call payoff. Upside is capped at ${formatUsd(usdToFixed(capped))} per hBTC, break-even at ${formatUsd(usdToFixed(geometry.breakEven))}.`}
      >
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--color-accent)" stopOpacity="0.16" />
            <stop offset="100%" stopColor="var(--color-accent)" stopOpacity="0" />
          </linearGradient>
        </defs>

        {/* Grid */}
        {geometry.yTicks.map((value) => (
          <g key={`y${value}`}>
            <line
              x1={PAD.left}
              x2={W - PAD.right}
              y1={geometry.y(value)}
              y2={geometry.y(value)}
              stroke="var(--color-line-subtle)"
              strokeWidth="1"
            />
            <text
              x={PAD.left - 8}
              y={geometry.y(value) + 4}
              textAnchor="end"
              className="tnum"
              fontSize="10"
              fill="var(--color-fg-subtle)"
            >
              {formatUsdCompact(usdToFixed(value))}
            </text>
          </g>
        ))}
        {geometry.ticks.map((value) => (
          <text
            key={`x${value}`}
            x={geometry.x(value)}
            y={H - 10}
            textAnchor="middle"
            className="tnum"
            fontSize="10"
            fill="var(--color-fg-subtle)"
          >
            {formatUsdCompact(usdToFixed(value))}
          </text>
        ))}

        {/* Holding hBTC outright, for comparison. */}
        <path
          d={geometry.holdPath}
          fill="none"
          stroke="var(--color-fg-subtle)"
          strokeWidth="1.25"
          strokeDasharray="4 3"
        />

        {/* The covered call. */}
        <path d={geometry.callArea} fill={`url(#${gradientId})`} />
        <path d={geometry.callPath} fill="none" stroke="var(--color-accent)" strokeWidth="2" />

        {/* Strike: where the upside stops. */}
        <line
          x1={geometry.x(geometry.strike)}
          x2={geometry.x(geometry.strike)}
          y1={PAD.top}
          y2={H - PAD.bottom}
          stroke="var(--color-warning)"
          strokeWidth="1"
          strokeDasharray="3 3"
        />
        <text
          x={geometry.x(geometry.strike)}
          y={PAD.top + 10}
          textAnchor="middle"
          fontSize="10"
          fill="var(--color-warning)"
        >
          strike
        </text>

        {/* Break-even, only when a premium has been quoted. */}
        {premiumUsd > 0 && (
          <>
            <line
              x1={geometry.x(geometry.breakEven)}
              x2={geometry.x(geometry.breakEven)}
              y1={PAD.top}
              y2={H - PAD.bottom}
              stroke="var(--color-positive)"
              strokeWidth="1"
              strokeDasharray="3 3"
            />
            <text
              x={geometry.x(geometry.breakEven)}
              y={H - PAD.bottom - 6}
              textAnchor="middle"
              fontSize="10"
              fill="var(--color-positive)"
            >
              break-even
            </text>
          </>
        )}

        {/* Spot. */}
        {spotUsd !== null && (
          <circle
            cx={geometry.x(geometry.spot)}
            cy={geometry.y(coveredCallPayoff({ settlement: geometry.spot, strike: geometry.strike, premium: premiumUsd }))}
            r="3.5"
            fill="var(--color-accent)"
            stroke="var(--color-canvas)"
            strokeWidth="1.5"
          />
        )}
      </svg>

      {/* Never colour alone — the legend names both series. */}
      <div className="text-fg-muted mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px]">
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden className="bg-accent h-0.5 w-4 rounded" />
          Covered call
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span
            aria-hidden
            className="h-0.5 w-4 rounded"
            style={{
              backgroundImage:
                'repeating-linear-gradient(90deg, var(--color-fg-subtle) 0 4px, transparent 4px 7px)',
            }}
          />
          Holding hBTC
        </span>
      </div>
    </div>
  );
}
