'use client';

/**
 * The earn page.
 *
 * Laid out as three bands rather than two long columns. The old shape put a
 * narrow action column beside five stacked cards, which meant the order book —
 * the thing that actually sets the premium — sat below the fold while a writer
 * was deciding what to ask for.
 *
 *   1. Series, horizontal. Four peers, same fields aligned, chosen once.
 *   2. Decide, three across. Write · price · sell, the whole decision visible
 *      at one time: what you are locking, what it is worth, what the book will
 *      pay for it.
 *   3. Hold. Positions, then the vault as a status strip rather than a card —
 *      it is reference, not an action, and it was taking up a screen.
 */

import { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Vault } from 'lucide-react';
import { cn } from '@/lib/cn';
import { Card, CardHeader, InfoHint, PageHeading } from '@/components/ui/primitives';
import { Amount } from '@/components/ui/amount';
import { CreateSeriesForm } from '@/components/earn/create-series-form';
import { NotDeployed } from '@/components/earn/not-deployed';
import { Positions } from '@/components/earn/positions';
import { PremiumMarket } from '@/components/earn/premium-market';
import { PricingPanel } from '@/components/earn/pricing-panel';
import { SeriesStrip } from '@/components/earn/series-strip';
import { SettlementPanel } from '@/components/earn/settlement-panel';
import { WriteForm } from '@/components/earn/write-form';
import { useNow } from '@/hooks/use-now';
import { useHbtcBalance } from '@/hooks/use-hashi';
import {
  useOptionBalances,
  usePriceFeed,
  useSeriesList,
  useSeriesRegistry,
  useVaultSnapshot,
  useWriterPositions,
} from '@/hooks/use-options';
import { isDeployed, type SeriesKey } from '@/lib/options/config';
import { compareSeries } from '@/lib/options/series';
import { DEFAULT_IV } from '@/lib/pricing/black-scholes';
import { formatTimestamp, formatUsd } from '@/lib/format';

export default function EarnPage() {
  const nowMs = useNow(1_000);
  const queryClient = useQueryClient();

  const { data: entries, isLoading: seriesLoading } = useSeriesList();
  const { data: registry } = useSeriesRegistry();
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
  const now = nowMs || Date.now();

  if (!isDeployed()) {
    return (
      <main className="mx-auto w-full max-w-[1280px] px-4 py-8 sm:px-6">
        <EarnHeading />
        <NotDeployed />
      </main>
    );
  }

  return (
    // `overflow-x-clip` rather than `hidden`: it stops a stray tooltip giving
    // the page a horizontal scrollbar without making this a scroll container.
    <main className="mx-auto w-full max-w-[1440px] space-y-6 overflow-x-clip px-4 py-8 sm:px-6">
      <EarnHeading />

      {/* 0 — admin only, and hidden for everyone else. */}
      <CreateSeriesForm
        series={registry ?? []}
        spotUsd={spotUsd}
        onCreated={() => setSelected(null)}
      />

      {/* 1 — pick a series. */}
      <SeriesStrip
        entries={sorted}
        selected={selected}
        onSelect={setSelected}
        spotUsd={spotUsd}
        volatility={volatility}
        nowMs={now}
        isLoading={seriesLoading}
      />

      {/* 2 — write it, price it, sell it. Side by side, one decision. */}
      {active && (
        <div className="grid items-start gap-6 xl:grid-cols-3">
          <WriteForm
            definition={active.definition}
            series={active.series}
            balanceSats={balance?.totalBalance ?? 0n}
            spotUsd={spotUsd}
            volatility={volatility}
            nowMs={now}
            onWritten={() => {
              void queryClient.invalidateQueries({ queryKey: ['satoshiflow'] });
              void queryClient.invalidateQueries({ queryKey: ['hashi', 'balance'] });
            }}
          />

          <PricingPanel
            symbol={active.definition.symbol}
            strikeUsd={active.series.strikeUsd}
            expiryMs={active.series.expiryMs}
            spotUsd={spotUsd}
            volatility={volatility}
            onVolatilityChange={setVolatility}
            nowMs={now}
          />

          <div className="space-y-6">
            <PremiumMarket
              definition={active.definition}
              series={active.series}
              optionBalanceSats={optionBalances.get(active.definition.key) ?? 0n}
              spotUsd={spotUsd}
              nowMs={now}
            />
            <SettlementPanel
              definition={active.definition}
              series={active.series}
              feed={feed}
              nowMs={now}
            />
          </div>
        </div>
      )}

      {/* 3 — what you are holding, and what backs it. */}
      <Positions
        entries={sorted}
        writerPositions={positions ?? []}
        optionBalances={optionBalances}
        spotUsd={spotUsd}
        nowMs={now}
        isLoading={seriesLoading}
      />

      <VaultStrip vault={vault} feed={feed} />
    </main>
  );
}

/**
 * The vault, as a row of figures rather than a card of rows.
 *
 * It is reference material — a reader checks it once to confirm the thing is
 * solvent and then ignores it. It does not deserve the vertical space four
 * stacked `FieldRow`s were taking.
 */
function VaultStrip({
  vault,
  feed,
}: {
  vault: ReturnType<typeof useVaultSnapshot>['data'];
  feed: ReturnType<typeof usePriceFeed>['data'];
}) {
  const hasObservation = Boolean(feed && feed.updates > 0n);

  return (
    <Card tone="muted">
      <CardHeader
        icon={<Vault className="size-4" />}
        tone="accent"
        title="Vault"
        description="The collateral behind every series, and where the settlement price comes from."
      />

      {/* One column on the narrowest screens: a hint icon in a right-hand
          column sits far enough across that its centred tooltip runs off the
          viewport and gives the whole page a horizontal scrollbar. */}
      <dl className="grid grid-cols-1 gap-px sm:grid-cols-2 lg:grid-cols-4">
        <Figure label="Collateral held">
          <Amount sats={vault?.totalBalanceSats ?? 0n} />
        </Figure>
        <Figure
          label="Owed to writers and holders"
          hint="Collateral locked and not yet released. The vault holds at least this much, always."
        >
          <Amount sats={vault?.obligationsSats ?? 0n} />
        </Figure>
        <Figure
          label="Unaccounted collateral"
          hint="Coins in the vault that its own books do not claim to owe. This should always read zero: settlement rounds payouts down and writer deductions up, so dust stays in the pool but stays booked as owed. Anything above zero means collateral arrived through a path that did not account for it."
        >
          <Amount sats={vault?.surplusSats ?? 0n} />
        </Figure>
        <Figure label="Settlement price feed" tone={hasObservation ? 'accent' : 'muted'}>
          <span className="tnum text-[15px]">
            {hasObservation ? formatUsd(feed!.priceUsd) : '—'}
          </span>
        </Figure>
      </dl>

      <p className="border-line-subtle text-fg-subtle border-t px-5 py-2.5 text-[12px] leading-4">
        {hasObservation ? (
          <>
            Last observation {formatTimestamp(feed!.observedAtMs)} from{' '}
            <span className="tnum text-fg-muted">{feed!.source || 'unknown source'}</span>.
          </>
        ) : (
          <>The price feed has no observation yet. Series cannot settle until it does.</>
        )}
        <InfoHint>
          On testnet the feed is pushed by our own reporter reading Pyth BTC/USD and cross-checking
          the DeepBook mid. It is a trusted role, and we would rather say so than dress one reporter
          up as an oracle network.
        </InfoHint>
      </p>
    </Card>
  );
}

function Figure({
  label,
  hint,
  tone = 'muted',
  children,
}: {
  label: string;
  hint?: string;
  /** `accent` marks the figure a reader came to this strip to check. */
  tone?: 'muted' | 'accent';
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        'px-5 py-3.5',
        tone === 'accent' ? 'bg-accent-muted/50' : 'bg-line-subtle/40',
      )}
    >
      <dt className="colhead flex items-center gap-1">
        {label}
        {hint && <InfoHint>{hint}</InfoHint>}
      </dt>
      <dd className="mt-1.5">{children}</dd>
    </div>
  );
}

function EarnHeading() {
  return (
    <PageHeading
      eyebrow="Covered calls · DeepBook"
      eyebrowTone="positive"
      title="Earn"
      description={
        <>
          Sell covered calls against your hBTC. Collateral is locked one for one, the option is a
          real coin you sell on a DeepBook order book, and settlement pays out of the collateral at
          a price recorded on chain.
        </>
      }
    />
  );
}
