'use client';

import { useEffect, useState } from 'react';
import { useCurrentAccount } from '@mysten/dapp-kit';
import { ArrowLeftRight, Wallet } from 'lucide-react';
import { cn } from '@/lib/cn';
import { Card, CardHeader, EmptyState } from '@/components/ui/primitives';
import { DepositAddress } from '@/components/bridge/deposit-address';
import { DetectedDeposits } from '@/components/bridge/detected-deposits';
import { DepositProgress } from '@/components/bridge/deposit-progress';
import { WithdrawForm } from '@/components/bridge/withdraw-form';
import { WithdrawProgress } from '@/components/bridge/withdraw-progress';
import { ProtocolStatus } from '@/components/bridge/protocol-status';
import { GasWarning } from '@/components/bridge/gas-warning';
import { getTracked, pruneTracked } from '@/lib/tracked';

type Direction = 'deposit' | 'withdraw';

export default function BridgePage() {
  const account = useCurrentAccount();
  const [direction, setDirection] = useState<Direction>('deposit');
  const [activeDeposit, setActiveDeposit] = useState<string | null>(null);
  const [activeWithdrawal, setActiveWithdrawal] = useState<string | null>(null);

  /**
   * Resume whatever was in flight when the tab was last closed. A deposit takes
   * around 70 minutes, so this is the normal case rather than an edge case.
   */
  useEffect(() => {
    if (!account) return;
    pruneTracked(account.address);
    const tracked = getTracked(account.address);
    const deposit = tracked.find((entry) => entry.kind === 'deposit');
    const withdrawal = tracked.find((entry) => entry.kind === 'withdrawal');
    if (deposit) setActiveDeposit(deposit.suiDigest);
    if (withdrawal) setActiveWithdrawal(withdrawal.suiDigest);
    if (withdrawal && !deposit) setDirection('withdraw');
  }, [account]);

  return (
    <div className="py-8">
      <header className="mb-6">
        <h1 className="text-[26px] leading-8 font-semibold tracking-tight">Bridge</h1>
        <p className="text-fg-muted mt-1 text-[13px]">
          Move native Bitcoin to Sui and back, secured by the Hashi validator committee.
        </p>
      </header>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="space-y-5">
          <Card>
            <div className="border-line-subtle flex items-center gap-1 border-b p-1.5">
              {(
                [
                  { key: 'deposit', label: 'BTC → hBTC' },
                  { key: 'withdraw', label: 'hBTC → BTC' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setDirection(tab.key)}
                  aria-pressed={direction === tab.key}
                  className={cn(
                    'flex-1 rounded-md px-3 py-2 text-[13px] font-medium transition-colors',
                    direction === tab.key ? 'bg-hover text-fg' : 'text-fg-muted hover:text-fg',
                  )}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {!account ? (
              <EmptyState
                icon={<Wallet className="size-4" />}
                title="Connect your wallet to begin"
                description="Your deposit address is derived from your Sui address, so we need to know who you are before we can generate one."
              />
            ) : direction === 'deposit' ? (
              <div className="p-5">
                <DepositAddress />
              </div>
            ) : null}
          </Card>

          {account && direction === 'deposit' && (
            <Card>
              <CardHeader
                title="Detected transactions"
                description="Anything paying your deposit address, confirmed or not"
              />
              <DetectedDeposits onSubmitted={setActiveDeposit} />
            </Card>
          )}

          {account && direction === 'withdraw' && <WithdrawForm onSubmitted={setActiveWithdrawal} />}

          {account && direction === 'deposit' && activeDeposit && (
            <DepositProgress digest={activeDeposit} />
          )}
          {account && direction === 'withdraw' && activeWithdrawal && (
            <WithdrawProgress digest={activeWithdrawal} />
          )}
        </div>

        <aside className="space-y-5">
          {account && <GasWarning />}
          <ProtocolStatus />
          <HowItWorks direction={direction} />
        </aside>
      </div>
    </div>
  );
}

function HowItWorks({ direction }: { direction: Direction }) {
  const steps =
    direction === 'deposit'
      ? [
          'Send signet BTC to your unique taproot deposit address.',
          'We detect the transaction before it even confirms.',
          'Record it on Sui — one signature, no waiting required.',
          'The committee confirms and mints hBTC to your wallet.',
        ]
      : [
          'Enter an amount and a signet destination address.',
          'Your hBTC is burned and the request is queued.',
          'Validators threshold-sign a real Bitcoin transaction.',
          'Native BTC lands in your wallet.',
        ];

  return (
    <Card>
      <CardHeader title="How it works" />
      <ol className="space-y-3 px-5 py-4">
        {steps.map((step, index) => (
          <li key={step} className="flex gap-3">
            <span className="bg-surface-2 text-fg-muted tnum flex size-5 shrink-0 items-center justify-center rounded-full text-[11px]">
              {index + 1}
            </span>
            <span className="text-fg-muted text-[12px] leading-[18px]">{step}</span>
          </li>
        ))}
      </ol>
      <div className="border-line-subtle text-fg-subtle flex items-start gap-2 border-t px-5 py-3 text-[12px] leading-4">
        <ArrowLeftRight className="mt-px size-3.5 shrink-0" />
        <span>
          Hashi is a decentralised collateralisation primitive, not a custodian. Bitcoin is held by a
          validator committee under threshold signatures.
        </span>
      </div>
    </Card>
  );
}
