'use client';

import { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Card, CardHeader, FieldRow, InfoHint } from '@/components/ui/primitives';
import { Amount } from '@/components/ui/amount';
import { NotDeployed } from '@/components/earn/not-deployed';
import { PayoffDiagram } from '@/components/earn/payoff-diagram';
import { Positions } from '@/components/earn/positions';
import { PremiumMarket } from '@/components/earn/premium-market';
import { SeriesSelector } from '@/components/earn/series-selector';
import { SettlementPanel } from '@/components/earn/settlement-panel';
import { WriteForm } from '@/components/earn/write-form';
import { useNow } from '@/hooks/use-now';
import { useHbtcBalance } from '@/hooks/use-hashi';
import {
  useOptionBalances,
  usePriceFeed,
  useSeriesList,
  useVaultSnapshot,
  useWriterPositions,
} from '@/hooks/use-options';
import { isDeployed, type SeriesKey } from '@/lib/options/config';
import { compareSeries } from '@/lib/options/series';
import { DEFAULT_IV, blackScholes, timeToExpiryYears } from '@/lib/pricing/black-scholes';
import { fixedToUsd, formatTimestamp, formatUsd } from '@/lib/format';

export default function EarnPage() {
  const nowMs = useNow(1_000);
  const queryClient = useQueryClient();

  const { data: entries, isLoading: seriesLoading } = useSeriesList();
  const { data: feed } = usePriceFeed();
  const { data: vault } = useVaultSnapshot();
  const { data: balance } = useHbtcBalance();
  const { data: positions } = useWriterPositions();
  const { balances: optionBalances } = useOptionBalances();

  const [selected, setSelected] = useState<SeriesKey | null>(null);
  const [volatility, setVolatility] = useState(DEFAULT_IV);

  const sorted = useMemo(() => {
    if (!entries) return [];
    return [...entries].sort((a, b) => compareSeries(a.series, b.series, nowMs || Date.now()));
  }, [entries, nowMs]);

  // Default to the first series that can still be written against, so the page
  // opens on something actionable rather than on whatever sorted first.
  useEffect(() => {
    if (selected === null && sorted.length > 0) setSelected(sorted[0]!.definition.key);
  }, [selected, sorted]);

  const active = sorted.find((entry) => entry.definition.key === selected) ?? sorted[0];
  const spotUsd = feed && feed.updates > 0n ? feed.priceUsd : null;

  if (!isDeployed()) {
    return (
      <main className="mx-auto w-full max-w-[1280px] px-4 py-8 sm:px-6">
        <PageHeading />
        <NotDeployed />
      </main>
    );
  }

  return (
    <main className="mx-auto w-full max-w-[1280px] px-4 py-8 sm:px-6">
      <PageHeading />

      <div className="grid gap-6 lg:grid-cols-[420px_minmax(0,1fr)]">
        {/* Action panel. First in the DOM so it is also first on mobile. */}
        <div className="space-y-6">
          <SeriesSelector
            entries={sorted}
            selected={selected}
            onSelect={setSelected}
            spotUsd={spotUsd}
            volatility={volatility}
            nowMs={nowMs || Date.now()}
            isLoading={seriesLoading}
          />

          {active && (
            <WriteForm
              definition={active.definition}
              series={active.series}
              balanceSats={balance?.totalBalance ?? 0n}
              spotUsd={spotUsd}
              volatility={volatility}
              onVolatilityChange={setVolatility}
              nowMs={nowMs || Date.now()}
              onWritten={() => {
                void queryClient.invalidateQueries({ queryKey: ['satoshiflow'] });
                void queryClient.invalidateQueries({ queryKey: ['hashi', 'balance'] });
              }}
            />
          )}
        </div>

        {/* Context. */}
        <div className="space-y-6">
          {active && (
            <Card>
              <CardHeader
                title="Payoff at settlement"
                description={`Per 1 hBTC of collateral in ${active.definition.symbol}.`}
              />
              <div className="px-5 py-4">
                <PayoffDiagram
                  spotUsd={spotUsd}
                  strikeUsd={active.series.strikeUsd}
                  premiumUsd={
                    spotUsd
                      ? Math.max(
                          0,
                          // The reference premium at the volatility the writer
                          // picked, so the diagram and the form agree.
                          fairPremium(active.series.strikeUsd, spotUsd, active.series.expiryMs, nowMs || Date.now(), volatility),
                        )
                      : 0
                  }
                />
              </div>
            </Card>
          )}

          {active && (
            <SettlementPanel
              definition={active.definition}
              series={active.series}
              feed={feed}
              nowMs={nowMs || Date.now()}
            />
          )}

          {active && (
            <PremiumMarket
              definition={active.definition}
              series={active.series}
              optionBalanceSats={optionBalances.get(active.definition.key) ?? 0n}
              spotUsd={spotUsd}
              nowMs={nowMs || Date.now()}
            />
          )}

          <Positions
            entries={sorted}
            writerPositions={positions ?? []}
            optionBalances={optionBalances}
            spotUsd={spotUsd}
            nowMs={nowMs || Date.now()}
            isLoading={seriesLoading}
          />

          <Card>
            <CardHeader
              title="Vault"
              description="The collateral behind every series, and where the settlement price comes from."
            />
            <div className="px-5 py-2">
              <FieldRow label="Collateral held">
                <Amount sats={vault?.totalBalanceSats ?? 0n} />
              </FieldRow>
              <FieldRow
                label="Owed to writers and holders"
                hint="Collateral locked and not yet released. The vault holds at least this much, always."
              >
                <Amount sats={vault?.obligationsSats ?? 0n} />
              </FieldRow>
              <FieldRow
                label="Unaccounted collateral"
                hint="Coins in the vault that its own books do not claim to owe. This should always read zero: settlement rounds payouts down and writer deductions up, so dust stays in the pool but stays booked as owed. Anything above zero means collateral arrived through a path that did not account for it."
              >
                <Amount sats={vault?.surplusSats ?? 0n} />
              </FieldRow>
              <FieldRow label="Settlement price feed" emphasis>
                <span className="tnum text-[15px]">
                  {feed && feed.updates > 0n ? formatUsd(feed.priceUsd) : '—'}
                </span>
              </FieldRow>
            </div>
            <p className="border-line-subtle text-fg-subtle border-t px-5 py-3 text-[12px] leading-4">
              {feed && feed.updates > 0n ? (
                <>
                  Last observation {formatTimestamp(feed.observedAtMs)} from{' '}
                  <span className="tnum text-fg-muted">{feed.source || 'unknown source'}</span>.
                </>
              ) : (
                <>The price feed has no observation yet. Series cannot settle until it does.</>
              )}
              <InfoHint>
                On testnet the feed is pushed by our own reporter reading Pyth BTC/USD and
                cross-checking the DeepBook mid. It is a trusted role, and we would rather say so
                than dress one reporter up as an oracle network.
              </InfoHint>
            </p>
          </Card>
        </div>
      </div>
    </main>
  );
}

function PageHeading() {
  return (
    <div className="mb-6">
      <h1 className="text-[28px] leading-[34px] font-semibold tracking-tight">Earn</h1>
      <p className="text-fg-muted mt-1 max-w-2xl text-[14px] leading-5">
        Sell covered calls against your hBTC. Collateral is locked one for one, the option is a real
        coin you sell on a DeepBook order book, and settlement pays out of the collateral at a price
        recorded on chain.
      </p>
    </div>
  );
}

/**
 * The payoff diagram needs the same reference premium the write form quotes,
 * and computing it here keeps the two from drifting when the volatility slider
 * moves.
 */
function fairPremium(
  strikeUsd: bigint,
  spotUsd: bigint,
  expiryMs: number,
  nowMs: number,
  volatility: number,
): number {
  return blackScholes({
    spot: fixedToUsd(spotUsd),
    strike: fixedToUsd(strikeUsd),
    timeYears: timeToExpiryYears(expiryMs, nowMs),
    volatility,
  }).call;
}
