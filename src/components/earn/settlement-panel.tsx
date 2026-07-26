'use client';

import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Gavel } from 'lucide-react';
import { Amount } from '@/components/ui/amount';
import { Button } from '@/components/ui/button';
import { ErrorNotice } from '@/components/ui/error-notice';
import { Card, CardHeader, FieldRow, InfoHint, StatusPill } from '@/components/ui/primitives';
import { normaliseError, type NormalisedError } from '@/lib/errors';
import { formatDuration, formatTimestamp, formatUsd } from '@/lib/format';
import type { SeriesDefinition } from '@/lib/options/config';
import { seriesPhase, type OnChainSeries } from '@/lib/options/series';
import { buildSettleSeries } from '@/lib/sui/satoshiflow';
import { useExecuteTransaction } from '@/lib/sui/execute';
import type { PriceFeedSnapshot } from '@/lib/sui/satoshiflow';

/**
 * Settlement, and the fact that anyone can trigger it.
 *
 * The price is not an input to this transaction — it comes from a shared feed
 * with freshness bounds enforced on chain — which is what makes a
 * capability-free entry point safe. Saying so on the surface where the button
 * lives is the point: "settlement is permissionless" is a claim a reader can
 * check against the absence of an admin field on this card.
 */
export function SettlementPanel({
  definition,
  series,
  feed,
  nowMs,
}: {
  definition: SeriesDefinition;
  series: OnChainSeries;
  feed: PriceFeedSnapshot | undefined;
  nowMs: number;
}) {
  const queryClient = useQueryClient();
  const { execute, isPending } = useExecuteTransaction();
  const [error, setError] = useState<NormalisedError | null>(null);

  const phase = seriesPhase(series, nowMs);
  if (phase === 'live') return null;

  const feedTooOld =
    feed !== undefined && feed.updates > 0n && feed.observedAtMs < series.expiryMs;

  async function settle() {
    setError(null);
    try {
      await execute(
        buildSettleSeries({ series: definition, seriesObjectId: series.objectId }),
      );
      await queryClient.invalidateQueries({ queryKey: ['satoshiflow'] });
    } catch (caught) {
      setError(normaliseError(caught));
    }
  }

  return (
    <Card>
      <CardHeader
        icon={<Gavel className="size-4" />}
        tone={series.settled ? 'accent' : 'warning'}
        title="Settlement"
        description={`${definition.symbol} expired ${formatDuration(nowMs - series.expiryMs)} ago.`}
        action={
          series.settled ? (
            <StatusPill tone={series.settlementUsd > series.strikeUsd ? 'active' : 'neutral'}>
              {series.settlementUsd > series.strikeUsd ? 'In the money' : 'Expired worthless'}
            </StatusPill>
          ) : (
            <StatusPill tone="pending">Awaiting price</StatusPill>
          )
        }
      />

      <div className="px-5 py-4">
        {series.settled ? (
          <>
            <FieldRow label="Strike">
              <span className="tnum text-[15px]">{formatUsd(series.strikeUsd)}</span>
            </FieldRow>
            <FieldRow
              label="Settlement price"
              hint="Captured once, at settlement, and stored on the series. Every exercise uses this identical number."
              emphasis
            >
              <span className="tnum text-[15px]">{formatUsd(series.settlementUsd)}</span>
            </FieldRow>
            <FieldRow label="Observed at">
              <span className="tnum text-[13px]">
                {formatTimestamp(series.settlementObservedAtMs)}
              </span>
            </FieldRow>
            <FieldRow label="Source">
              <span className="tnum text-fg-muted text-[12px]">
                {series.settlementSource || '—'}
              </span>
            </FieldRow>
            <FieldRow label="Payout per 1 hBTC of collateral">
              <Amount
                sats={
                  series.settlementUsd > series.strikeUsd
                    ? (100_000_000n * (series.settlementUsd - series.strikeUsd)) /
                      series.settlementUsd
                    : 0n
                }
                size="md"
              />
            </FieldRow>
          </>
        ) : (
          <div className="flex items-start gap-3">
            <span
              aria-hidden
              className="bg-warning-muted mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md text-warning"
            >
              <Gavel className="size-4" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-fg text-[13px] font-medium">
                Anyone can settle this series
                <InfoHint>
                  `settle_series` takes no capability. The price comes from the shared feed, and
                  the contract rejects an observation taken before expiry or too long after it —
                  so there is nothing for the caller to influence.
                </InfoHint>
              </p>
              <p className="text-fg-muted mt-1 text-[12px] leading-5">
                {feedTooOld
                  ? 'The price feed has not published an observation since this series expired. Settlement will abort until it does.'
                  : 'Settling records the price on the series and unlocks exercise and reclaim for everyone holding it.'}
              </p>
              {feed && (
                <p className="text-fg-subtle mt-2 text-[12px]">
                  Feed:{' '}
                  <span className="tnum text-fg-muted">
                    {feed.updates > 0n ? formatUsd(feed.priceUsd) : 'no observation yet'}
                  </span>
                  {feed.updates > 0n && (
                    <>
                      {' · '}
                      <span className="tnum">{formatTimestamp(feed.observedAtMs)}</span>
                    </>
                  )}
                </p>
              )}
              <Button
                size="sm"
                className="mt-3"
                loading={isPending}
                disabled={feedTooOld}
                disabledReason={
                  feedTooOld ? 'The price feed has no observation from after expiry yet.' : undefined
                }
                onClick={settle}
              >
                Settle series
              </Button>
            </div>
          </div>
        )}

        {error && (
          <div className="mt-4">
            <ErrorNotice error={error} onDismiss={() => setError(null)} />
          </div>
        )}
      </div>
    </Card>
  );
}
