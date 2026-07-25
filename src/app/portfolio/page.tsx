'use client';

import Link from 'next/link';
import { useCurrentAccount } from '@mysten/dapp-kit';
import { Coins, Layers, Wallet } from 'lucide-react';
import { Amount, SuiAmount } from '@/components/ui/amount';
import { Button } from '@/components/ui/button';
import { Card, CardHeader, EmptyState, InfoHint, Skeleton } from '@/components/ui/primitives';
import { HistoryTable } from '@/components/portfolio/history-table';
import { useBalanceComposition, useHbtcBalance, useSuiBalance } from '@/hooks/use-hashi';
import { HBTC, suiAddressUrl } from '@/lib/config';
import { AddressChip } from '@/components/ui/primitives';

export default function PortfolioPage() {
  const account = useCurrentAccount();
  const { data: balance, isLoading } = useHbtcBalance();
  const { data: sui, isLoading: suiLoading } = useSuiBalance();
  const { data: composition, isLoading: compositionLoading } = useBalanceComposition(HBTC.type);

  if (!account) {
    return (
      <div className="py-8">
        <Card>
          <EmptyState
            icon={<Wallet className="size-4" />}
            title="Connect your wallet"
            description="Your hBTC balance and bridge history will appear here."
          />
        </Card>
      </div>
    );
  }

  return (
    <div className="py-8">
      <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[26px] leading-8 font-semibold tracking-tight">Portfolio</h1>
          <div className="mt-1.5">
            <AddressChip value={account.address} href={suiAddressUrl(account.address)} lead={10} tail={6} />
          </div>
        </div>
        <Link href="/">
          <Button variant="secondary" size="sm">
            Bridge more Bitcoin
          </Button>
        </Link>
      </header>

      <div className="mb-5 grid gap-4 sm:grid-cols-3">
        <Card className="p-5">
          <div className="text-fg-muted mb-2 flex items-center gap-1.5 text-[13px]">
            <Coins className="size-3.5" />
            hBTC balance
          </div>
          {isLoading ? (
            <Skeleton className="h-10 w-48" />
          ) : (
            <Amount sats={balance?.totalBalance ?? 0n} unit="hBTC" size="xl" />
          )}
        </Card>

        <Card className="p-5">
          <div className="text-fg-muted mb-2 flex items-center gap-1.5 text-[13px]">
            <Layers className="size-3.5" />
            Held as
            <InfoHint>
              hBTC is registered through Sui's coin registry, so it is held as a balance recorded
              directly against your address rather than as separate Coin objects. Older Sui coins,
              including SUI itself, are held as objects.
            </InfoHint>
          </div>
          {compositionLoading ? (
            <Skeleton className="h-10 w-40" />
          ) : composition ? (
            <>
              <span className="text-[20px] leading-10">
                {composition.inCoinObjects > 0n && composition.inAddressBalance > 0n
                  ? 'Objects + address'
                  : composition.inCoinObjects > 0n
                    ? 'Coin objects'
                    : 'Address balance'}
              </span>
              {composition.inCoinObjects > 0n && (
                <p className="text-fg-subtle mt-0.5 text-[12px]">
                  {balance?.coinObjectCount ?? 0} coin object
                  {(balance?.coinObjectCount ?? 0) === 1 ? '' : 's'}
                </p>
              )}
            </>
          ) : (
            <span className="text-fg-subtle text-[13px]">Unavailable</span>
          )}
        </Card>

        <Card className="p-5">
          <div className="text-fg-muted mb-2 flex items-center gap-1.5 text-[13px]">
            <Wallet className="size-3.5" />
            SUI for gas
          </div>
          {suiLoading ? (
            <Skeleton className="h-10 w-32" />
          ) : sui !== undefined ? (
            <SuiAmount mist={sui} size="xl" />
          ) : (
            // Never leave a skeleton spinning on a failed read — it is
            // indistinguishable from a slow one and hides the actual problem.
            <span className="text-fg-subtle text-[13px]">Could not read balance</span>
          )}
        </Card>
      </div>

      <Card>
        <CardHeader
          title="Bridge history"
          description="Every deposit and withdrawal for this address, newest first"
        />
        <HistoryTable />
      </Card>
    </div>
  );
}
