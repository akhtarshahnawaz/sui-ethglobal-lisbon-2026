'use client';

/**
 * The series row.
 *
 * Horizontal rather than a vertical list, because the four series are peers —
 * a stacked list reads as a ranking, and the comparison the set exists to make
 * (B against C isolates strike, B against D isolates time) is only legible
 * when they sit side by side and the same field lines up across all four.
 *
 * Each card is deliberately shallow. Everything that needs depth — the payoff,
 * the book, the settlement state — belongs to the *selected* series and lives
 * below, where it has room.
 */

import { cn } from '@/lib/cn';
import { formatDuration, formatPercent, formatUsd, usdToFixed } from '@/lib/format';
import { Card, CardHeader, InfoHint, Skeleton, StatusPill, type Tone } from '@/components/ui/primitives';
import type { SeriesDefinition } from '@/lib/options/config';
import { seriesState, type OnChainSeries, type SeriesPhase } from '@/lib/options/series';

const PHASE: Record<SeriesPhase, { label: string; tone: Tone }> = {
  live: { label: 'Live', tone: 'success' },
  'awaiting-settlement': { label: 'Awaiting settlement', tone: 'pending' },
  'settled-itm': { label: 'Settled · ITM', tone: 'active' },
  'settled-otm': { label: 'Settled · worthless', tone: 'neutral' },
};

export interface SeriesEntry {
  definition: SeriesDefinition;
  series: OnChainSeries;
}

export function SeriesStrip({
  entries,
  selected,
  onSelect,
  spotUsd,
  volatility,
  nowMs,
  isLoading,
}: {
  entries: SeriesEntry[];
  selected: string | null;
  onSelect: (key: SeriesDefinition['key']) => void;
  spotUsd: bigint | null;
  volatility: number;
  nowMs: number;
  isLoading: boolean;
}) {
  return (
    <Card>
      <CardHeader
        title="Series"
        description="A series is one strike and one expiry. Pick the one you want to sell against."
      />

      {isLoading ? (
        <div className="grid grid-cols-2 gap-2 p-3 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-[132px] w-full rounded-md" />
          ))}
        </div>
      ) : entries.length === 0 ? (
        <p className="text-fg-muted px-5 py-8 text-center text-[13px]">
          The registry has no live series yet. One has to be created before anything can be
          written.
        </p>
      ) : (
        <ul
          className="grid grid-cols-1 gap-2 p-3 sm:grid-cols-2 lg:grid-cols-4"
          role="radiogroup"
          aria-label="Option series"
        >
          {entries.map(({ definition, series }) => {
            const state = seriesState(series, { nowMs, spotUsd, volatility });
            const phase = PHASE[state.phase];
            const isSelected = selected === definition.key;

            return (
              <li key={definition.key}>
                <button
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  onClick={() => onSelect(definition.key)}
                  className={cn(
                    'h-full w-full rounded-md border px-3 py-2.5 text-left transition-colors duration-100',
                    isSelected
                      ? 'border-accent bg-accent-muted'
                      : 'border-line bg-surface-2 hover:bg-hover hover:border-line-strong',
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-fg truncate text-[14px] font-medium">{definition.symbol}</p>
                    <StatusPill tone={phase.tone} pulse={state.phase === 'live'}>
                      {phase.label}
                    </StatusPill>
                  </div>
                  <p className="text-fg-muted mt-0.5 text-[12px]">{definition.tenor}</p>

                  <dl className="mt-2 space-y-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <dt className="text-fg-subtle text-[11px]">Strike</dt>
                      <dd className="tnum text-fg text-[13px]">{formatUsd(series.strikeUsd)}</dd>
                    </div>
                    <div className="flex items-baseline justify-between gap-2">
                      <dt className="text-fg-subtle text-[11px]">
                        {state.phase === 'live' ? 'Expires in' : 'Expired'}
                      </dt>
                      <dd className="tnum text-fg text-[13px]">
                        {state.phase === 'live' ? formatDuration(state.msToExpiry) : '—'}
                      </dd>
                    </div>
                    <div className="flex items-baseline justify-between gap-2">
                      <dt className="text-fg-subtle text-[11px]">Fair premium</dt>
                      <dd className="tnum text-fg text-[13px]">
                        {state.fairPremium === null
                          ? '—'
                          : formatUsd(usdToFixed(state.fairPremium))}
                      </dd>
                    </div>
                  </dl>

                  {state.delta !== null && (
                    <p className="border-line-subtle text-fg-subtle mt-2 border-t pt-1.5 text-[11px]">
                      <span className="tnum text-fg-muted">
                        {formatPercent(state.delta, { dp: 0 })}
                      </span>{' '}
                      chance of finishing above
                      {state.moneyness !== null && (
                        <>
                          {' · spot '}
                          <span
                            className={cn(
                              'tnum',
                              state.moneyness >= 1 ? 'text-[--color-warning]' : 'text-fg-muted',
                            )}
                          >
                            {formatPercent(state.moneyness - 1, { sign: true })}
                          </span>
                        </>
                      )}
                    </p>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}

      <p className="border-line-subtle text-fg-subtle border-t px-5 py-2.5 text-[12px] leading-4">
        Fair premium is a Black–Scholes reference at the assumed volatility, not a quote.
        <InfoHint>
          The premium you actually receive is whatever the DeepBook order book fills your ask at.
          This figure only pre-fills the price.
        </InfoHint>
      </p>
    </Card>
  );
}
