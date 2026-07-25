'use client';

import { useCallback, useEffect, useState } from 'react';
import { useCurrentAccount } from '@mysten/dapp-kit';
import { useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Radar } from 'lucide-react';
import { Amount } from '@/components/ui/amount';
import { Button } from '@/components/ui/button';
import {
  AddressChip,
  EmptyState,
  Skeleton,
  StatusPill,
} from '@/components/ui/primitives';
import { ErrorNotice } from '@/components/ui/error-notice';
import { useDepositWatcher, type DepositGroup } from '@/hooks/use-deposit-watcher';
import { useHashiConfig } from '@/hooks/use-hashi';
import { useExecuteTransaction } from '@/lib/sui/execute';
import { suiClient } from '@/lib/sui/client';
import { normaliseError, type NormalisedError } from '@/lib/errors';
import { getTracked, trackOperation } from '@/lib/tracked';
import { btcTxUrl } from '@/lib/config';

export function DetectedDeposits({ onSubmitted }: { onSubmitted: (digest: string) => void }) {
  const account = useCurrentAccount();
  const { data: groups, isLoading, isError, error } = useDepositWatcher();

  /**
   * Transactions already recorded from this browser, keyed by Bitcoin txid.
   *
   * `findUsedUtxos` only reports a UTXO as used once the committee has APPROVED
   * it, which can be hours after recording. Relying on it alone left the button
   * live through that whole window, inviting a duplicate submission that the
   * chain would abort — exactly the wasted signature the pre-flight exists to
   * prevent. Local tracking closes the gap.
   *
   * Populated after mount rather than in a state initialiser: localStorage does
   * not exist during SSR and seeding from it would risk a hydration mismatch.
   */
  const [recorded, setRecorded] = useState<Map<string, string>>(new Map());

  useEffect(() => {
    if (!account) return;
    setRecorded(
      new Map(
        getTracked(account.address)
          .filter((entry) => entry.kind === 'deposit')
          .map((entry) => [entry.btcTxid, entry.suiDigest]),
      ),
    );
  }, [account]);

  const markRecorded = useCallback((txid: string, digest: string) => {
    setRecorded((prev) => new Map(prev).set(txid, digest));
  }, []);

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

  return (
    <div className="divide-line-subtle divide-y">
      {groups.map((group) => (
        <DepositRow
          key={group.txid}
          group={group}
          recordedDigest={recorded.get(group.txid) ?? null}
          onRecorded={markRecorded}
          onSubmitted={onSubmitted}
        />
      ))}
    </div>
  );
}

function DepositRow({
  group,
  recordedDigest,
  onRecorded,
  onSubmitted,
}: {
  group: DepositGroup;
  /** Set once this txid has been recorded from this browser, before approval. */
  recordedDigest: string | null;
  onRecorded: (txid: string, digest: string) => void;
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

      onRecorded(group.txid, result.digest);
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
      */}
      {!group.alreadyUsed && !recordedDigest && group.confirmations < threshold && (
        <p className="text-fg-subtle mt-3 text-[12px] leading-4">
          You can record this now — the committee waits for the remaining confirmations itself.
        </p>
      )}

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
