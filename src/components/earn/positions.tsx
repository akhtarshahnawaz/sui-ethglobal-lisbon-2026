'use client';

import { useState } from 'react';
import { useCurrentAccount } from '@mysten/dapp-kit';
import { useQueryClient } from '@tanstack/react-query';
import { Layers, PenLine, Wallet } from 'lucide-react';
import { Amount } from '@/components/ui/amount';
import { Button } from '@/components/ui/button';
import { ErrorNotice } from '@/components/ui/error-notice';
import {
  Card,
  CardHeader,
  EmptyState,
  InfoHint,
  Skeleton,
  StatusPill,
  type Tone,
} from '@/components/ui/primitives';
import { normaliseError, type NormalisedError } from '@/lib/errors';
import { formatDuration, formatUsd } from '@/lib/format';
import type { SeriesDefinition } from '@/lib/options/config';
import {
  intrinsicSats,
  payoutForSats,
  reclaimableSats,
  seriesPhase,
  type OnChainSeries,
} from '@/lib/options/series';
import { buildExercise, buildReclaim, buildSettleSeries, type WriterPositionRow } from '@/lib/sui/satoshiflow';
import { useExecuteTransaction } from '@/lib/sui/execute';
import type { SeriesEntry } from './series-strip';

/**
 * Every position the connected wallet holds, on both sides of the trade.
 *
 * The action column always shows the action that is actually available on
 * chain right now — *Waiting for expiry*, *Settle*, *Reclaim* — rather than a
 * button that will abort. The three are mutually exclusive and derived from
 * the same `seriesPhase` the series selector uses, so the two panels can never
 * disagree about what state a series is in.
 */
export function Positions({
  entries,
  writerPositions,
  optionBalances,
  spotUsd,
  nowMs,
  isLoading,
}: {
  entries: SeriesEntry[];
  writerPositions: WriterPositionRow[];
  optionBalances: Map<SeriesDefinition['key'], bigint>;
  spotUsd: bigint | null;
  nowMs: number;
  isLoading: boolean;
}) {
  const account = useCurrentAccount();
  const queryClient = useQueryClient();
  const { execute, isPending } = useExecuteTransaction();
  const [error, setError] = useState<NormalisedError | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  async function run(id: string, build: () => ReturnType<typeof buildSettleSeries>) {
    setError(null);
    setBusyId(id);
    try {
      await execute(build());
      await queryClient.invalidateQueries({ queryKey: ['satoshiflow'] });
    } catch (caught) {
      setError(normaliseError(caught));
    } finally {
      setBusyId(null);
    }
  }

  const holderRows = entries
    .map((entry) => ({ entry, units: optionBalances.get(entry.definition.key) ?? 0n }))
    .filter((row) => row.units > 0n);

  if (isLoading) {
    return (
      <Card>
        <CardHeader icon={<Layers className="size-4" />} tone="accent" title="Your positions" />
        <div className="space-y-2 p-4">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-12 w-full" />
          ))}
        </div>
      </Card>
    );
  }

  if (!account) {
    return (
      <Card>
        <CardHeader icon={<Layers className="size-4" />} tone="accent" title="Your positions" />
        <EmptyState
          icon={<Layers className="size-4" />}
          title="No wallet connected"
          description="Connect a wallet to see the calls you have written and the option tokens you hold."
        />
      </Card>
    );
  }

  if (writerPositions.length === 0 && holderRows.length === 0) {
    return (
      <Card>
        <CardHeader icon={<Layers className="size-4" />} tone="accent" title="Your positions" />
        <EmptyState
          icon={<Layers className="size-4" />}
          title="Nothing written yet"
          description="Write a covered call above and your position will appear here, with the action available at each stage of its life."
        />
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      {error && <ErrorNotice error={error} onDismiss={() => setError(null)} />}

      {writerPositions.length > 0 && (
        <Card>
          <CardHeader
            icon={<PenLine className="size-4" />}
            tone="accent"
            title="Written"
            description="Calls you sold. Your hBTC is locked as collateral until the series settles and you reclaim it."
          />
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px]">
              <thead>
                <tr className="border-line-subtle bg-well/40 border-b">
                  <th className="colhead px-5 py-2.5 text-left">Series</th>
                  <th className="colhead px-3 py-2.5 text-right">Collateral</th>
                  <th className="colhead px-3 py-2.5 text-right">Reclaimable</th>
                  <th className="colhead px-3 py-2.5 text-left">Status</th>
                  <th className="colhead px-5 py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {writerPositions.map((position) => {
                  const entry = entries.find((e) => e.definition.key === position.seriesKey);
                  if (!entry) return null;
                  const phase = seriesPhase(entry.series, nowMs);
                  const reclaimable = reclaimableSats(position.collateralSats, entry.series);

                  return (
                    <tr
                      key={position.objectId}
                      className="border-line-subtle hover:bg-hover h-12 border-b last:border-b-0"
                    >
                      <td className="tnum text-fg px-5 text-[13px]">
                        {entry.definition.symbol}
                      </td>
                      <td className="px-3 text-right">
                        <Amount sats={position.collateralSats} size="sm" unit={null} />
                      </td>
                      <td className="px-3 text-right">
                        {entry.series.settled ? (
                          <Amount sats={reclaimable} size="sm" unit={null} />
                        ) : (
                          <span className="tnum text-fg-subtle text-[12px]">—</span>
                        )}
                      </td>
                      <td className="px-3">
                        <PhaseCell series={entry.series} nowMs={nowMs} />
                      </td>
                      <td className="px-5 text-right">
                        {phase === 'live' && (
                          <span className="text-fg-subtle text-[12px]">Waiting for expiry</span>
                        )}
                        {phase === 'awaiting-settlement' && (
                          <Button
                            size="sm"
                            variant="secondary"
                            loading={isPending && busyId === entry.series.objectId}
                            onClick={() =>
                              run(entry.series.objectId, () =>
                                buildSettleSeries({
                                  series: entry.definition,
                                  seriesObjectId: entry.series.objectId,
                                }),
                              )
                            }
                          >
                            Settle
                          </Button>
                        )}
                        {entry.series.settled && (
                          <Button
                            size="sm"
                            loading={isPending && busyId === position.objectId}
                            onClick={() =>
                              run(position.objectId, () =>
                                buildReclaim({
                                  series: entry.definition,
                                  seriesObjectId: entry.series.objectId,
                                  positionId: position.objectId,
                                  sender: account.address,
                                }),
                              )
                            }
                          >
                            Reclaim
                          </Button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {holderRows.length > 0 && (
        <Card>
          <CardHeader
            icon={<Wallet className="size-4" />}
            tone="positive"
            title="Held"
            description="Option tokens you own. After settlement these are exercised for whatever they are worth."
          />
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px]">
              <thead>
                <tr className="border-line-subtle bg-well/40 border-b">
                  <th className="colhead px-5 py-2.5 text-left">Series</th>
                  <th className="colhead px-3 py-2.5 text-right">Units</th>
                  <th className="colhead px-3 py-2.5 text-right">
                    <span className="inline-flex items-center gap-1">
                      Intrinsic
                      <InfoHint>
                        What the tokens would pay if the series settled at the current price.
                        Before settlement this is an estimate; after it, it is the payout.
                      </InfoHint>
                    </span>
                  </th>
                  <th className="colhead px-3 py-2.5 text-left">Status</th>
                  <th className="colhead px-5 py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {holderRows.map(({ entry, units }) => {
                  const settled = entry.series.settled;
                  const value = settled
                    ? payoutForSats(units, entry.series.strikeUsd, entry.series.settlementUsd)
                    : spotUsd
                      ? intrinsicSats(units, entry.series.strikeUsd, spotUsd)
                      : null;

                  return (
                    <tr
                      key={entry.definition.key}
                      className="border-line-subtle hover:bg-hover h-12 border-b last:border-b-0"
                    >
                      <td className="tnum text-fg px-5 text-[13px]">
                        {entry.definition.symbol}
                      </td>
                      <td className="px-3 text-right">
                        <Amount sats={units} size="sm" unit={null} />
                      </td>
                      <td className="px-3 text-right">
                        {value === null ? (
                          <span className="tnum text-fg-subtle text-[12px]">—</span>
                        ) : (
                          <Amount sats={value} size="sm" unit={null} />
                        )}
                      </td>
                      <td className="px-3">
                        <PhaseCell series={entry.series} nowMs={nowMs} />
                      </td>
                      <td className="px-5 text-right">
                        {settled ? (
                          <Button
                            size="sm"
                            variant={entry.series.settlementUsd > entry.series.strikeUsd ? 'primary' : 'secondary'}
                            loading={isPending && busyId === `ex-${entry.definition.key}`}
                            onClick={() =>
                              run(`ex-${entry.definition.key}`, () =>
                                buildExercise({
                                  series: entry.definition,
                                  seriesObjectId: entry.series.objectId,
                                  unitsSats: units,
                                  sender: account.address,
                                }),
                              )
                            }
                          >
                            {entry.series.settlementUsd > entry.series.strikeUsd
                              ? 'Exercise'
                              : 'Burn worthless'}
                          </Button>
                        ) : (
                          <span className="text-fg-subtle text-[12px]">
                            {seriesPhase(entry.series, nowMs) === 'live'
                              ? 'Tradeable until expiry'
                              : 'Awaiting settlement'}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}

const PHASE_TONE: Record<ReturnType<typeof seriesPhase>, { label: string; tone: Tone }> = {
  live: { label: 'Live', tone: 'success' },
  'awaiting-settlement': { label: 'Expired', tone: 'pending' },
  'settled-itm': { label: 'In the money', tone: 'active' },
  'settled-otm': { label: 'Worthless', tone: 'neutral' },
};

function PhaseCell({ series, nowMs }: { series: OnChainSeries; nowMs: number }) {
  const phase = seriesPhase(series, nowMs);
  const { label, tone } = PHASE_TONE[phase];

  return (
    <div className="flex flex-col items-start gap-0.5">
      <StatusPill tone={tone} pulse={phase === 'live'}>
        {label}
      </StatusPill>
      <span className="tnum text-fg-subtle text-[11px]">
        {phase === 'live'
          ? formatDuration(series.expiryMs - nowMs)
          : series.settled
            ? formatUsd(series.settlementUsd)
            : 'awaiting price'}
      </span>
    </div>
  );
}
