'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useCurrentAccount } from '@mysten/dapp-kit';
import { Amount } from '@/components/ui/amount';
import { AddressChip, Card, CardHeader, StatusPill } from '@/components/ui/primitives';
import { Countdown, Elapsed, Lifecycle, type Step } from './lifecycle';
import { useDepositStatus, useHashiConfig } from '@/hooks/use-hashi';
import { useTxConfirmations } from '@/hooks/use-deposit-watcher';
import { btcTxUrl, suiTxUrl } from '@/lib/config';

/**
 * Live progress for one submitted deposit.
 *
 * There are two consecutive waits here and they are NOT the same thing:
 *
 *   1. Bitcoin confirmations   — observable from the chain, we count them
 *   2. Committee approval      — opaque, only visible as approvalTimestampMs
 *
 * An earlier version drove the "Confirming on Bitcoin" step off approval alone,
 * so a deposit with 9 of 6 confirmations still read "waiting for 6
 * confirmations" while it was actually waiting on the committee. It looked
 * broken when it was merely early. The two waits are now separate steps with
 * their own live readouts, and every in-flight step shows how long it has been
 * running — "waiting" with no elapsed time is indistinguishable from "stuck".
 */
export function DepositProgress({ digest }: { digest: string }) {
  const account = useCurrentAccount();
  const queryClient = useQueryClient();
  const { data: config } = useHashiConfig();
  const { data: info, isLoading } = useDepositStatus(digest);

  const approvedAt = info?.approvalTimestampMs ? Number(info.approvalTimestampMs) : null;
  const confirmableAt = info?.confirmableAtMs ? Number(info.confirmableAtMs) : null;
  const minted = info?.status === 'confirmed';
  const expired = info?.status === 'expired';
  const threshold = Number(config?.bitcoinConfirmationThreshold ?? 6n);
  const recordedAt = info?.timestampMs ? Number(info.timestampMs) : null;

  const { data: btc } = useTxConfirmations(info?.btcTxid, threshold);
  const confirmations = btc?.confirmations ?? 0;
  // Approval implies the committee already saw enough confirmations, so treat
  // it as satisfied even if the mempool read is lagging or unavailable.
  const confirmationsMet = approvedAt !== null || confirmations >= threshold;

  /**
   * Signet has no record of the transaction this deposit was recorded against.
   *
   * A recorded deposit names one specific txid, and that txid can stop existing:
   * record an unconfirmed transaction, watch it get replaced, and the request on
   * Sui now points at something that will never appear in a block. The committee
   * will never approve it and the request will expire on its own.
   *
   * Approval proves the committee found the transaction, so it overrides this —
   * only an unapproved deposit can be chasing a ghost.
   */
  const vanished = approvedAt === null && btc?.known === false;

  const steps: Step[] = [
    {
      key: 'recorded',
      title: 'Deposit recorded on Sui',
      detail: <AddressChip value={digest} href={suiTxUrl(digest)} lead={10} tail={6} />,
      state: 'done',
      timestampMs: recordedAt,
    },
    {
      key: 'confirming',
      // Tense tracks state. A step titled "Confirming" with a tick beside it
      // reads as still running no matter what the icon says, and the icon is
      // the thing people check last.
      title: vanished
        ? 'Transaction not found on Bitcoin'
        : confirmationsMet
          ? 'Confirmed on Bitcoin'
          : 'Confirming on Bitcoin',
      detail: vanished ? (
        <>
          Signet has no record of this transaction — it never made it into a block. This deposit
          cannot be confirmed and will expire.
        </>
      ) : confirmationsMet ? (
        btc ? (
          <>
            <span className="tnum">{confirmations}</span> confirmations — threshold of{' '}
            <span className="tnum">{threshold}</span> met.
          </>
        ) : (
          'Confirmation threshold met.'
        )
      ) : btc ? (
        <>
          <span className="tnum">{confirmations}</span> of{' '}
          <span className="tnum">{threshold}</span> confirmations. Signet blocks average around 20
          minutes.
        </>
      ) : (
        `Waiting for ${threshold} signet confirmations.`
      ),
      state: expired || vanished ? 'failed' : confirmationsMet ? 'done' : 'active',
      timestampMs: null,
    },
    {
      key: 'approved',
      title: approvedAt ? 'Approved by the committee' : 'Awaiting committee approval',
      detail: approvedAt ? null : confirmationsMet ? (
        <>
          Bitcoin is confirmed — now waiting on the validator committee to threshold-sign.
          {recordedAt && (
            <>
              {' '}
              <Elapsed since={recordedAt} /> since this was recorded.
            </>
          )}
        </>
      ) : (
        'Threshold signature over the Bitcoin transaction.'
      ),
      // Once confirmations are met this is the step actually in flight, so it
      // shows as active rather than sitting greyed out with nothing running.
      state: expired
        ? 'pending'
        : approvedAt
          ? 'done'
          : confirmationsMet
            ? 'active'
            : 'pending',
      timestampMs: approvedAt,
    },
    {
      key: 'mintable',
      title: minted ? 'hBTC minted' : 'Safety window',
      detail:
        minted || !confirmableAt ? null : Date.now() < confirmableAt ? (
          <>
            Mintable in <Countdown
              toMs={confirmableAt}
              onElapsed={() => {
                void queryClient.invalidateQueries({ queryKey: ['hashi', 'depositStatus', digest] });
                void queryClient.invalidateQueries({ queryKey: ['hashi', 'balance'] });
              }}
            />{' '}
            — a protocol delay after approval, before minting.
          </>
        ) : (
          'Window elapsed, minting shortly.'
        ),
      state: minted ? 'done' : confirmableAt ? 'active' : 'pending',
      timestampMs: minted ? confirmableAt : null,
    },
  ];

  return (
    <Card>
      <CardHeader
        title={
          minted
            ? 'Deposit complete'
            : expired
              ? 'Deposit expired'
              : vanished
                ? 'Deposit cannot complete'
                : 'Deposit in progress'
        }
        description={
          minted ? (
            'Complete — hBTC is in your wallet.'
          ) : vanished ? (
            'Recorded against a transaction that is not on signet'
          ) : recordedAt ? (
            <>
              Recorded <Elapsed since={recordedAt} /> ago
            </>
          ) : (
            'Reading status from the Hashi deposit queue'
          )
        }
        action={
          expired ? (
            <StatusPill tone="danger">Expired</StatusPill>
          ) : vanished ? (
            <StatusPill tone="danger">Not on Bitcoin</StatusPill>
          ) : minted ? (
            <StatusPill tone="success">Complete</StatusPill>
          ) : (
            <StatusPill tone="active" pulse>
              In progress
            </StatusPill>
          )
        }
      />

      <div className="px-5 py-4">
        {info && (
          <div className="border-line-subtle mb-4 flex items-center justify-between border-b pb-4">
            <Amount sats={info.amountSats} unit="hBTC" size="lg" />
            {info.btcTxid && (
              <AddressChip
                value={info.btcTxid.replace(/^0x/, '')}
                href={btcTxUrl(info.btcTxid.replace(/^0x/, ''))}
                tone="btc"
                lead={8}
                tail={6}
              />
            )}
          </div>
        )}

        {isLoading && !info ? (
          <p className="text-fg-muted py-4 text-[13px]">Locating this deposit…</p>
        ) : (
          <Lifecycle steps={steps} />
        )}

        {vanished && (
          <p className="text-fg-muted mt-4 text-[12px] leading-4">
            This usually means the transaction was replaced before it confirmed — common with signet
            faucet payouts, which get rebuilt and rebroadcast under a new txid. Nothing was lost:
            your Bitcoin is whatever actually landed at your deposit address, and it is still listed
            under Detected transactions above, still recordable. This request will expire on its own.
          </p>
        )}

        {expired && (
          <p className="text-fg-muted mt-4 text-[12px] leading-4">
            This deposit expired before the committee could confirm it. The Bitcoin was not taken —
            it remains spendable at the deposit address and can be recorded again.
          </p>
        )}

        {minted && account && (
          <p className="text-fg-muted mt-4 text-[12px] leading-4">
            Your hBTC has been minted and is in your wallet.
          </p>
        )}
      </div>
    </Card>
  );
}
