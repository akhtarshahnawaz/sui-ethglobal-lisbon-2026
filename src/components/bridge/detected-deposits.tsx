'use client';

import { useState } from 'react';
import { useCurrentAccount } from '@mysten/dapp-kit';
import { useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, ChevronDown, Radar } from 'lucide-react';
import { Amount } from '@/components/ui/amount';
import { cn } from '@/lib/cn';
import { Button } from '@/components/ui/button';
import {
  AddressChip,
  EmptyState,
  Skeleton,
  StatusPill,
} from '@/components/ui/primitives';
import { ErrorNotice } from '@/components/ui/error-notice';
import { useDepositWatcher, type DepositGroup } from '@/hooks/use-deposit-watcher';
import { useHashiConfig, useRecordedDeposits } from '@/hooks/use-hashi';
import { useExecuteTransaction } from '@/lib/sui/execute';
import { suiClient } from '@/lib/sui/client';
import { normaliseError, type NormalisedError } from '@/lib/errors';
import { trackOperation } from '@/lib/tracked';
import { btcTxUrl } from '@/lib/config';

export function DetectedDeposits({ onSubmitted }: { onSubmitted: (digest: string) => void }) {
  const { data: groups, isLoading, isError, error } = useDepositWatcher();

  /**
   * Which detected transactions have already been recorded, keyed by txid.
   *
   * Chain-backed (see useRecordedDeposits), so this survives cleared site data
   * and works on a device that never submitted the deposit.
   *
   * It has to exist separately from `findUsedUtxos`, which only reports a UTXO
   * as used once the committee has APPROVED it — up to hours after recording.
   * Relying on that alone left the button live for the whole gap, inviting a
   * duplicate submission the chain would then abort.
   */
  const recorded = useRecordedDeposits();

  if (isLoading) {
    return (
      <div className="space-y-2 p-5">
        <Skeleton className="h-16 w-full rounded-md" />
      </div>
    );
  }

  if (isError) {
    return (
      <div className="p-5">
        <ErrorNotice error={normaliseError(error)} />
        <p className="text-fg-subtle mt-3 text-[12px]">
          Automatic detection is unavailable. Your Bitcoin is safe — it will still be credited once
          you record the deposit, and detection will resume on its own.
        </p>
      </div>
    );
  }

  if (!groups || groups.length === 0) {
    return (
      <EmptyState
        icon={<Radar className="size-4" />}
        title="Watching for your deposit"
        description="Send signet BTC to the address above and it will appear here within about 20 seconds, before it even confirms."
      />
    );
  }

  /**
   * Bridged deposits are collapsed away by default.
   *
   * Hashi's committee takes custody of the deposit UTXO but does not spend it
   * until it funds someone's withdrawal, so on Bitcoin it stays unspent — and
   * this list, which is built from the address's unspent outputs, would show
   * every deposit you have ever made, forever. That turns a to-do list into an
   * archive. Portfolio already keeps the permanent record, so they collapse
   * behind a count rather than disappearing.
   */
  const outstanding = groups.filter((g) => !g.alreadyUsed);
  const bridged = groups.filter((g) => g.alreadyUsed);

  return (
    <>
      {outstanding.length > 0 ? (
        <div className="divide-line-subtle divide-y">
          {outstanding.map((group) => (
            <DepositRow
              key={group.txid}
              group={group}
              recordedDigest={recorded.get(group.txid) ?? null}
              onSubmitted={onSubmitted}
            />
          ))}
        </div>
      ) : (
        <EmptyState
          icon={<Radar className="size-4" />}
          title="Nothing waiting to be recorded"
          description="Send signet BTC to the address above and it will appear here within about 20 seconds, before it even confirms."
        />
      )}

      {bridged.length > 0 && (
        <BridgedSummary groups={bridged} onSubmitted={onSubmitted} recorded={recorded} />
      )}
    </>
  );
}

/** Collapsed list of deposits already taken into the protocol's UTXO pool. */
function BridgedSummary({
  groups,
  recorded,
  onSubmitted,
}: {
  groups: DepositGroup[];
  recorded: Map<string, string>;
  onSubmitted: (digest: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const total = groups.reduce((sum, g) => sum + g.totalSats, 0n);

  return (
    <div className="border-line-subtle border-t">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="text-fg-muted hover:text-fg hover:bg-hover/40 flex w-full items-center gap-2 px-5 py-3 text-left text-[12px] transition-colors"
      >
        <ChevronDown className={cn('size-3.5 transition-transform', open && 'rotate-180')} />
        <span>
          {groups.length} previously bridged ·{' '}
          <Amount sats={total} unit="BTC" size="sm" className="text-inherit" />
        </span>
      </button>

      {open && (
        <div className="divide-line-subtle border-line-subtle divide-y border-t">
          {groups.map((group) => (
            <DepositRow
              key={group.txid}
              group={group}
              recordedDigest={recorded.get(group.txid) ?? null}
              onSubmitted={onSubmitted}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function DepositRow({
  group,
  recordedDigest,
  onSubmitted,
}: {
  group: DepositGroup;
  /** Sui digest, once this txid has been recorded. Null while unrecorded. */
  recordedDigest: string | null;
  onSubmitted: (digest: string) => void;
}) {
  const account = useCurrentAccount();
  const { data: config } = useHashiConfig();
  const { execute, isPending } = useExecuteTransaction();
  const queryClient = useQueryClient();
  const [failure, setFailure] = useState<NormalisedError | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const threshold = Number(config?.bitcoinConfirmationThreshold ?? 6n);
  const minimum = config?.bitcoinDepositMinimum ?? 0n;
  const belowMinimum = group.totalSats < minimum;

  // Every reason the button might be dead, in the order the user hits them.
  const blocked = group.alreadyUsed
    ? 'This transaction has already been bridged.'
    : recordedDigest
      ? 'You have already recorded this deposit — it is waiting on the committee.'
      : belowMinimum
        ? `Below the ${minimum} sat protocol minimum. This deposit would be rejected on-chain.`
        : config?.paused
          ? 'The Hashi protocol is currently paused.'
          : null;

  async function submit() {
    if (!account) return;
    setFailure(null);
    setSubmitting(true);
    try {
      const transaction = suiClient.hashi.tx.deposit({
        // Display-order txid, 0x-prefixed. The SDK reverses to internal byte
        // order itself — pre-reversing here would leave the committee hunting
        // for a transaction that does not exist.
        txid: `0x${group.txid}`,
        utxos: group.outputs.map((o) => ({ vout: o.vout, amountSats: o.amountSats })),
        recipient: account.address,
      });

      const result = await execute(transaction);

      trackOperation(account.address, {
        kind: 'deposit',
        suiDigest: result.digest,
        btcTxid: group.txid,
        vouts: group.outputs.map((o) => o.vout),
        amountSats: group.totalSats.toString(),
        startedAt: Date.now(),
      });

      void queryClient.invalidateQueries({ queryKey: ['btc', 'watch'] });
      void queryClient.invalidateQueries({ queryKey: ['hashi', 'history'] });
      onSubmitted(result.digest);
    } catch (error) {
      setFailure(normaliseError(error));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="px-5 py-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <Amount sats={group.totalSats} unit="BTC" size="lg" />
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <AddressChip
              value={group.txid}
              href={btcTxUrl(group.txid)}
              tone="btc"
              lead={10}
              tail={8}
            />
            {group.outputs.length > 1 && (
              <span className="text-fg-subtle text-[12px]">
                {group.outputs.length} outputs, batched into one transaction
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-col items-end gap-2">
          {group.alreadyUsed ? (
            <StatusPill tone="neutral">Already bridged</StatusPill>
          ) : recordedDigest ? (
            <StatusPill tone="active" pulse>
              Recorded — awaiting committee
            </StatusPill>
          ) : group.confirmations >= threshold ? (
            <StatusPill tone="success">
              <CheckCircle2 className="size-3" />
              {group.confirmations} confirmations
            </StatusPill>
          ) : group.confirmations === 0 ? (
            // Not "0 / 6 confirmations". A transaction still in the mempool is
            // not early, it is provisional — it can be replaced and stop
            // existing, and the pill is the only thing most people read.
            <StatusPill tone="pending" pulse>
              Unconfirmed — still in the mempool
            </StatusPill>
          ) : (
            <StatusPill tone="pending" pulse>
              {group.confirmations} / {threshold} confirmations
            </StatusPill>
          )}

          <Button
            size="sm"
            onClick={submit}
            loading={submitting || isPending}
            disabled={Boolean(blocked)}
            disabledReason={blocked ?? undefined}
          >
            Record deposit
          </Button>
        </div>
      </div>

      {/*
        Confirmations keep accruing while the deposit is recorded on Sui, so we
        deliberately do NOT gate submission on reaching the threshold — the
        committee waits for confirmations itself. Recording early just starts
        the clock sooner.

        Zero confirmations is the one case where that advice stops being true.
        A transaction in the mempool can still be replaced, and a deposit
        recorded against a replaced transaction names a txid that will never
        appear in a block: the committee never approves it, and the request sits
        at "0 of 6" until it expires. Signet faucets do exactly this, which is
        how a real deposit was lost to an hour of silent waiting.
      */}
      {!group.alreadyUsed &&
        !recordedDigest &&
        (group.confirmations === 0 ? (
          <p className="text-fg-subtle mt-3 text-[12px] leading-4">
            Still unconfirmed. Recording now works, but if this transaction is replaced before it
            confirms — faucet payouts often are — the deposit will name a transaction that never
            lands, and it will expire. Waiting for one confirmation avoids that.
          </p>
        ) : group.confirmations < threshold ? (
          <p className="text-fg-subtle mt-3 text-[12px] leading-4">
            You can record this now — the committee waits for the remaining confirmations itself.
          </p>
        ) : null)}

      {recordedDigest && !group.alreadyUsed && (
        <p className="text-fg-subtle mt-3 text-[12px] leading-4">
          Recorded on Sui. It stays listed here until the committee approves it and mints your hBTC
          — progress is tracked below.
        </p>
      )}

      {blocked && group.alreadyUsed && (
        <p className="text-fg-subtle mt-3 text-[12px] leading-4">
          This transaction&apos;s outputs are already in the protocol&apos;s UTXO pool. Check your
          history — the hBTC has either arrived or is on its way.
        </p>
      )}

      {failure && (
        <div className="mt-3">
          <ErrorNotice error={failure} onDismiss={() => setFailure(null)} />
        </div>
      )}
    </div>
  );
}
