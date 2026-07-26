'use client';

import { useEffect, useMemo, useState } from 'react';
import { useCurrentAccount } from '@mysten/dapp-kit';
import { ArrowLeftRight, Radar, Route, Wallet } from 'lucide-react';
import { cn } from '@/lib/cn';
import { Card, CardHeader, EmptyState, PageHeading } from '@/components/ui/primitives';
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

/** Ignore anything older than this outright — it belongs in Portfolio, not here. */
const RESUME_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * How long a finished operation lingers on the bridge page.
 *
 * Long enough to see the outcome after stepping away, short enough that the
 * page stays a workspace rather than an archive. Portfolio keeps history
 * permanently, so nothing is lost when a card ages out.
 */
const COMPLETED_GRACE_MS = 60 * 60 * 1000;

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

  /**
   * Every operation worth showing, from chain. Plural on purpose.
   *
   * Nothing stops you recording two Bitcoin transactions minutes apart, and an
   * earlier version tracked only the newest — the first silently vanished from
   * the page while still in flight, leaving no way to follow it.
   *
   * An operation stays listed while it is unfinished, then for COMPLETED_GRACE_MS
   * after it lands so the outcome is visible.
   */
  const fromChain = useMemo(() => {
    const now = Date.now();
    const withinWindow = (ms: bigint) => now - Number(ms) < RESUME_WINDOW_MS;

    const deposits: string[] = [];
    const withdrawals: string[] = [];

    for (const item of history ?? []) {
      if (!withinWindow(item.timestampMs)) continue;

      if (item.kind === 'deposit') {
        const mintedAt = item.confirmableAtMs ? Number(item.confirmableAtMs) : null;
        const settled = item.approved && mintedAt !== null && now >= mintedAt;
        if (!settled || now - mintedAt! < COMPLETED_GRACE_MS) deposits.push(item.suiTxDigest);
      } else {
        const settled = item.status === 'Confirmed';
        if (!settled || now - Number(item.timestampMs) < COMPLETED_GRACE_MS) {
          withdrawals.push(item.suiTxDigest);
        }
      }
    }

    return { deposits, withdrawals };
  }, [history]);

  /**
   * Merge in this session's submissions and the local cache, newest first.
   * Chain is authoritative; the extras only cover the seconds before the
   * indexer catches up. De-duplicated by digest.
   */
  const activeDeposits = useMemo(
    () => dedupe([submittedDeposit, ...fromChain.deposits, cachedDeposit]),
    [submittedDeposit, fromChain.deposits, cachedDeposit],
  );
  const activeWithdrawals = useMemo(
    () => dedupe([submittedWithdrawal, ...fromChain.withdrawals, cachedWithdrawal]),
    [submittedWithdrawal, fromChain.withdrawals, cachedWithdrawal],
  );

  useEffect(() => {
    if (activeWithdrawals.length > 0 && activeDeposits.length === 0) setDirection('withdraw');
  }, [activeWithdrawals.length, activeDeposits.length]);

  return (
    <div className="py-8">
      <PageHeading
        eyebrow="Bitcoin ⇄ Sui"
        eyebrowTone="btc"
        title="Bridge"
        description="Move native Bitcoin to Sui and back, secured by the Hashi validator committee."
      />

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="space-y-5">
          <Card tone="primary">
            <div className="border-line-subtle flex items-center gap-1 border-b p-1.5">
              {(
                [
                  { key: 'deposit', from: 'BTC', to: 'hBTC' },
                  { key: 'withdraw', from: 'hBTC', to: 'BTC' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setDirection(tab.key)}
                  aria-pressed={direction === tab.key}
                  className={cn(
                    'flex-1 rounded-md px-3 py-2 text-[13px] font-medium transition-colors',
                    direction === tab.key
                      ? 'bg-accent-muted text-fg ring-1 ring-inset ring-accent/25'
                      : 'text-fg-muted hover:text-fg hover:bg-hover',
                  )}
                >
                  {/* The two sides of the bridge are colour-coded the way the
                      rest of the app codes them: orange is Bitcoin, blue is
                      Sui. The arrow then reads as a direction, not a label. */}
                  <AssetTicker ticker={tab.from} active={direction === tab.key} />
                  <span className="text-fg-subtle mx-1.5">→</span>
                  <AssetTicker ticker={tab.to} active={direction === tab.key} />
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
                icon={<Radar className="size-4" />}
                tone="btc"
                title="Detected transactions"
                description="Anything paying your deposit address, confirmed or not"
              />
              <DetectedDeposits onSubmitted={setSubmittedDeposit} />
            </Card>
          )}

          {account && direction === 'withdraw' && <WithdrawForm onSubmitted={setSubmittedWithdrawal} />}

          {account &&
            direction === 'deposit' &&
            activeDeposits.map((digest) => <DepositProgress key={digest} digest={digest} />)}
          {account &&
            direction === 'withdraw' &&
            activeWithdrawals.map((digest) => <WithdrawProgress key={digest} digest={digest} />)}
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

/** Drop nulls and duplicates, preserving order. */
function dedupe(values: (string | null)[]): string[] {
  return [...new Set(values.filter((v): v is string => v !== null))];
}

/** Bitcoin-side tickers render orange, Sui-side ones blue. Nothing else does. */
function AssetTicker({ ticker, active }: { ticker: 'BTC' | 'hBTC'; active: boolean }) {
  return (
    <span
      className={cn(
        'tnum text-[13px]',
        !active
          ? 'text-inherit'
          : ticker === 'BTC'
            ? 'text-btc'
            : 'text-accent',
      )}
    >
      {ticker}
    </span>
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
    <Card tone="muted">
      <CardHeader icon={<Route className="size-4" />} tone="accent" title="How it works" />
      <ol className="space-y-3 px-5 py-4">
        {steps.map((step, index) => (
          <li key={step} className="flex gap-3">
            <span className="bg-accent-muted text-accent tnum ring-accent/20 flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-medium ring-1 ring-inset">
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
