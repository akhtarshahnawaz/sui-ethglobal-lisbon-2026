'use client';

import { useEffect, useMemo, useState } from 'react';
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
import { useTransactionHistory } from '@/hooks/use-hashi';

type Direction = 'deposit' | 'withdraw';

/** Only resurface an operation from chain history if it is recent enough to care about. */
const RESUME_WINDOW_MS = 24 * 60 * 60 * 1000;

export default function BridgePage() {
  const account = useCurrentAccount();
  const { data: history } = useTransactionHistory();
  const [direction, setDirection] = useState<Direction>('deposit');
  const [submittedDeposit, setSubmittedDeposit] = useState<string | null>(null);
  const [submittedWithdrawal, setSubmittedWithdrawal] = useState<string | null>(null);
  const [cachedDeposit, setCachedDeposit] = useState<string | null>(null);
  const [cachedWithdrawal, setCachedWithdrawal] = useState<string | null>(null);

  /**
   * Local cache of what was in flight, read after mount.
   *
   * This is a fallback, NOT the source of truth. It only covers the gap between
   * submitting and the indexer picking the operation up — clearing site data
   * must not lose a deposit that is sitting on chain.
   */
  useEffect(() => {
    if (!account) return;
    pruneTracked(account.address);
    const tracked = getTracked(account.address);
    setCachedDeposit(tracked.find((e) => e.kind === 'deposit')?.suiDigest ?? null);
    setCachedWithdrawal(tracked.find((e) => e.kind === 'withdrawal')?.suiDigest ?? null);
  }, [account]);

  /** Most recent operation of each kind, from chain. Survives cleared storage. */
  const fromChain = useMemo(() => {
    const recent = (ms: bigint) => Date.now() - Number(ms) < RESUME_WINDOW_MS;
    const items = history ?? [];
    return {
      deposit: items.find((i) => i.kind === 'deposit' && recent(i.timestampMs))?.suiTxDigest ?? null,
      withdrawal:
        items.find((i) => i.kind === 'withdrawal' && recent(i.timestampMs))?.suiTxDigest ?? null,
    };
  }, [history]);

  // This session's action wins, then chain (authoritative), then local cache.
  const activeDeposit = submittedDeposit ?? fromChain.deposit ?? cachedDeposit;
  const activeWithdrawal = submittedWithdrawal ?? fromChain.withdrawal ?? cachedWithdrawal;

  useEffect(() => {
    if (activeWithdrawal && !activeDeposit) setDirection('withdraw');
  }, [activeWithdrawal, activeDeposit]);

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
              <DetectedDeposits onSubmitted={setSubmittedDeposit} />
            </Card>
          )}

          {account && direction === 'withdraw' && <WithdrawForm onSubmitted={setSubmittedWithdrawal} />}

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
