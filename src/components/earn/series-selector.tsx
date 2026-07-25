'use client';

import { cn } from '@/lib/cn';
import { formatDuration, formatPercent, formatUsd, usdToFixed } from '@/lib/format';
import { Card, CardHeader, InfoHint, Skeleton, StatusPill, type Tone } from '@/components/ui/primitives';
import type { SeriesDefinition } from '@/lib/options/config';
import { seriesState, type OnChainSeries, type SeriesPhase } from '@/lib/options/series';

const PHASE: Record<SeriesPhase, { label: string; tone: Tone }> = {
  live: { label: 'Live', tone: 'success' },
  'awaiting-settlement': { label: 'Awaiting settlement', tone: 'pending' },
  'settled-itm': { label: 'Settled · in the money', tone: 'active' },
  'settled-otm': { label: 'Settled · worthless', tone: 'neutral' },
};

export interface SeriesEntry {
  definition: SeriesDefinition;
  series: OnChainSeries;
}

export function SeriesSelector({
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
        description="Each series is a fixed strike and expiry. Pick the one you want to sell."
      />

      {isLoading ? (
        <div className="space-y-2 p-3">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-[74px] w-full rounded-md" />
          ))}
        </div>
      ) : (
        <ul className="space-y-2 p-3" role="radiogroup" aria-label="Option series">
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
                    'w-full rounded-md border px-3 py-3 text-left transition-colors duration-100',
                    isSelected
                      ? 'border-accent bg-accent-muted'
                      : 'border-line bg-surface-2 hover:bg-hover hover:border-line-strong',
                  )}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-fg text-[14px] font-medium">{definition.symbol}</p>
                      <p className="text-fg-muted mt-0.5 text-[12px]">{definition.tenor}</p>
                    </div>
                    <StatusPill tone={phase.tone} pulse={state.phase === 'live'}>
                      {phase.label}
                    </StatusPill>
                  </div>

                  <dl className="mt-2.5 grid grid-cols-3 gap-2">
                    <div>
                      <dt className="text-fg-subtle text-[11px]">Strike</dt>
                      <dd className="tnum text-fg text-[13px]">{formatUsd(series.strikeUsd)}</dd>
                    </div>
                    <div>
                      <dt className="text-fg-subtle text-[11px]">
                        {state.phase === 'live' ? 'Expires in' : 'Expired'}
                      </dt>
                      <dd className="tnum text-fg text-[13px]">
                        {state.phase === 'live' ? formatDuration(state.msToExpiry) : '—'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-fg-subtle text-[11px]">Fair premium</dt>
                      <dd className="tnum text-fg text-[13px]">
                        {state.fairPremium === null
                          ? '—'
                          : formatUsd(usdToFixed(state.fairPremium))}
                      </dd>
                    </div>
                  </dl>

                  {state.moneyness !== null && (
                    <p className="text-fg-subtle mt-2 text-[11px]">
                      Spot is{' '}
                      <span
                        className={cn(
                          'tnum',
                          state.moneyness >= 1 ? 'text-[--color-warning]' : 'text-fg-muted',
                        )}
                      >
                        {formatPercent(state.moneyness - 1, { sign: true })}
                      </span>{' '}
                      against this strike
                      {state.delta !== null && (
                        <>
                          {' · '}
                          <span className="tnum text-fg-muted">
                            {formatPercent(state.delta, { dp: 0 })}
                          </span>{' '}
                          chance of finishing above it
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

      <p className="border-line-subtle text-fg-subtle border-t px-5 py-3 text-[12px] leading-4">
        Fair premium is a Black–Scholes reference at the volatility shown below, not a quote.
        <InfoHint>
          The premium you actually receive is whatever the DeepBook order book fills your ask at.
          This figure only pre-fills the price.
        </InfoHint>
      </p>
    </Card>
  );
}
