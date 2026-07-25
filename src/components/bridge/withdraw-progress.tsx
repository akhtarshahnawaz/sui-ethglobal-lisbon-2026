'use client';

import { useState } from 'react';
import { useCurrentAccount } from '@mysten/dapp-kit';
import { useQueryClient } from '@tanstack/react-query';
import { witnessProgramToAddress } from '@mysten/hashi';
import { Amount } from '@/components/ui/amount';
import { Button } from '@/components/ui/button';
import { AddressChip, Card, CardHeader, StatusPill } from '@/components/ui/primitives';
import { ErrorNotice } from '@/components/ui/error-notice';
import { Countdown, Elapsed, Lifecycle, type Step } from './lifecycle';
import { useHashiConfig, useTransactionHistory, useWithdrawalStatus } from '@/hooks/use-hashi';
import { suiClient } from '@/lib/sui/client';
import { useExecuteTransaction } from '@/lib/sui/execute';
import { normaliseError, type NormalisedError } from '@/lib/errors';
import { BITCOIN_NETWORK, btcAddressUrl, btcTxUrl, suiTxUrl } from '@/lib/config';

const ORDER = ['Requested', 'Approved', 'Processing', 'Signed', 'Confirmed'] as const;

/**
 * Titles carry tense, so a step reads correctly whether it is running or done.
 *
 * A gerund next to a tick ("Building the Bitcoin transaction" ✓) reads as still
 * running — people parse the words before the icon. The deposit timeline had
 * the same fault and it made a healthy deposit look stuck.
 */
const STEP_COPY: Record<
  (typeof ORDER)[number],
  { active: string; done: string; detail: string }
> = {
  Requested: {
    active: 'Requesting withdrawal',
    done: 'Withdrawal requested',
    detail: 'hBTC burned, request queued.',
  },
  Approved: {
    active: 'Awaiting committee approval',
    done: 'Approved by the committee',
    detail: 'Validators agreed to the payout.',
  },
  Processing: {
    active: 'Building the Bitcoin transaction',
    done: 'Bitcoin transaction built',
    detail: 'Selecting UTXOs and fees.',
  },
  Signed: {
    active: 'Threshold-signing',
    done: 'Threshold-signed',
    detail: 'MPC signature complete, broadcasting.',
  },
  Confirmed: {
    active: 'Broadcasting to Bitcoin',
    done: 'Bitcoin sent',
    detail: 'The payout transaction is on-chain.',
  },
};

export function WithdrawProgress({ digest }: { digest: string }) {
  const account = useCurrentAccount();
  const queryClient = useQueryClient();
  const { data: config } = useHashiConfig();
  const { data: info, isLoading } = useWithdrawalStatus(digest);
  const { data: history } = useTransactionHistory();
  const { execute } = useExecuteTransaction();

  const [cancelling, setCancelling] = useState(false);
  const [failure, setFailure] = useState<NormalisedError | null>(null);

  const cancelled = info?.status === 'cancelled';

  /**
   * Hashi's status names the milestone **reached**, not the work in flight:
   * `Approved` means approval is finished and the next stage is what is running.
   *
   * Treating it as the in-flight stage put the spinner one step behind for the
   * whole lifecycle — a withdrawal whose committee had demonstrably approved
   * still read "Awaiting committee approval", which is exactly the state that
   * makes working software look broken.
   */
  const reachedIndex =
    info && !cancelled ? ORDER.indexOf(info.status as (typeof ORDER)[number]) : -1;
  const activeIndex = info?.status === 'Confirmed' ? -1 : reachedIndex + 1;

  const requestedAtMs = info?.timestampMs ? Number(info.timestampMs) : null;
  const cooldownMs = config ? Number(config.withdrawalCancellationCooldownMs) : null;
  const cancellableAtMs = requestedAtMs && cooldownMs ? requestedAtMs + cooldownMs : null;

  /**
   * All three on-chain cancellation conditions, mirrored client-side so the
   * button is only live when the transaction would actually succeed:
   *   1. caller is the original requester
   *   2. status is still Requested or Approved (not past committee commitment)
   *   3. the cooldown has elapsed
   */
  const isRequester = Boolean(info && account && info.sender === account.address);
  const statusAllowsCancel = info?.status === 'Requested' || info?.status === 'Approved';
  const cooldownElapsed = cancellableAtMs !== null && Date.now() >= cancellableAtMs;

  const cancelBlocked = cancelled
    ? 'This withdrawal was already cancelled.'
    : !isRequester
      ? 'Only the address that requested this withdrawal can cancel it.'
      : !statusAllowsCancel
        ? 'The committee has already committed to this payout — it can no longer be cancelled.'
        : !cooldownElapsed
          ? 'The cancellation cooldown has not elapsed yet.'
          : null;

  /**
   * Destination address.
   *
   * `withdrawalStatus` declares a `bitcoinAddress` field but returns it **empty**
   * (`Uint8Array(0)`), while `transactionHistory` returns the real witness
   * program for the same withdrawal. So the card silently showed no destination
   * — on a withdrawal screen, the one value you most want to check before
   * trusting it. Falls back to history, which is the field that is populated.
   */
  const historyItem = history?.find(
    (item) => item.kind === 'withdrawal' && item.suiTxDigest === digest,
  );
  const addressBytes =
    info?.bitcoinAddress && info.bitcoinAddress.length > 0
      ? info.bitcoinAddress
      : historyItem?.kind === 'withdrawal'
        ? historyItem.bitcoinAddress
        : undefined;

  let destination: string | null = null;
  if (addressBytes && addressBytes.length > 0) {
    try {
      // Both surfaces return the witness program, not the text address.
      destination = witnessProgramToAddress(addressBytes, BITCOIN_NETWORK);
    } catch {
      destination = null;
    }
  }

  // Same fallback for the payout txid — whichever surface publishes it first.
  const btcTxid =
    info?.btcTxid ?? (historyItem?.kind === 'withdrawal' ? historyItem.btcTxid : null);

  const steps: Step[] = ORDER.map((status, index): Step => {
    const state: Step['state'] = cancelled
      ? index === 0
        ? 'failed'
        : 'pending'
      : index <= reachedIndex
        ? 'done'
        : index === activeIndex
          ? 'active'
          : 'pending';

    return {
      key: status,
      title:
        cancelled && index === 0
          ? 'Withdrawal cancelled'
          : state === 'done'
            ? STEP_COPY[status].done
            : STEP_COPY[status].active,
      detail:
        cancelled && index === 0
          ? 'Your hBTC was returned in full.'
          : index <= reachedIndex || index === activeIndex
            ? STEP_COPY[status].detail
            : null,
      state,
      timestampMs: index === 0 ? requestedAtMs : null,
    };
  });

  async function cancel() {
    if (!account || !info) return;
    setFailure(null);
    setCancelling(true);
    try {
      const transaction = suiClient.hashi.tx.cancelWithdrawal({
        requestId: info.requestId,
        // The unsigned Transaction does not know its sender at build time, so
        // the recipient of the returned hBTC has to be named explicitly.
        recipient: account.address,
      });
      await execute(transaction);
      void queryClient.invalidateQueries({ queryKey: ['hashi'] });
    } catch (error) {
      setFailure(normaliseError(error));
    } finally {
      setCancelling(false);
    }
  }

  return (
    <Card>
      <CardHeader
        title={
          cancelled
            ? 'Withdrawal cancelled'
            : info?.status === 'Confirmed'
              ? 'Withdrawal complete'
              : 'Withdrawal in progress'
        }
        description={
          requestedAtMs && info?.status !== 'Confirmed' && !cancelled ? (
            <>
              Requested <Elapsed since={requestedAtMs} /> ago
            </>
          ) : undefined
        }
        action={
          cancelled ? (
            <StatusPill tone="neutral">Cancelled</StatusPill>
          ) : info?.status === 'Confirmed' ? (
            <StatusPill tone="success">Complete</StatusPill>
          ) : (
            <StatusPill tone="active" pulse>
              {info?.status ?? 'Submitting'}
            </StatusPill>
          )
        }
      />

      <div className="px-5 py-4">
        {info && (
          <div className="border-line-subtle mb-4 border-b pb-4">
            <Amount sats={info.btcAmountSats} unit="BTC" size="lg" />
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
              {destination && (
                <span className="flex items-center gap-1.5">
                  <span className="text-fg-subtle text-[12px]">to</span>
                  <AddressChip
                    value={destination}
                    href={btcAddressUrl(destination)}
                    tone="btc"
                    lead={10}
                    tail={6}
                  />
                </span>
              )}
              <AddressChip value={digest} href={suiTxUrl(digest)} lead={8} tail={6} />
            </div>
          </div>
        )}

        {isLoading && !info ? (
          <p className="text-fg-muted py-4 text-[13px]">Locating this withdrawal…</p>
        ) : (
          <Lifecycle steps={steps} />
        )}

        {btcTxid && (
          <div className="border-line-subtle mt-4 border-t pt-4">
            <p className="text-fg-muted mb-1.5 text-[12px]">Bitcoin payout transaction</p>
            <AddressChip
              value={btcTxid}
              href={btcTxUrl(btcTxid)}
              tone="btc"
              lead={12}
              tail={8}
            />
          </div>
        )}

        {failure && (
          <div className="mt-4">
            <ErrorNotice error={failure} onDismiss={() => setFailure(null)} />
          </div>
        )}

        {!cancelled && info?.status !== 'Confirmed' && (
          <div className="border-line-subtle mt-4 flex items-center justify-between gap-3 border-t pt-4">
            <p className="text-fg-subtle text-[12px] leading-4">
              {statusAllowsCancel && !cooldownElapsed && cancellableAtMs ? (
                <>
                  Cancellable in <Countdown toMs={cancellableAtMs} />. Cancelling returns your hBTC
                  in full.
                </>
              ) : statusAllowsCancel && cooldownElapsed ? (
                'You can still cancel this and get your hBTC back.'
              ) : (
                'Past the point of cancellation — the payout is committed.'
              )}
            </p>
            <Button
              variant="destructive"
              size="sm"
              onClick={cancel}
              loading={cancelling}
              disabled={Boolean(cancelBlocked)}
              disabledReason={cancelBlocked ?? undefined}
            >
              Cancel
            </Button>
          </div>
        )}
      </div>
    </Card>
  );
}
