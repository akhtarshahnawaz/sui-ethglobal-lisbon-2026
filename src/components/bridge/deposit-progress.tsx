'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useCurrentAccount } from '@mysten/dapp-kit';
import { Amount } from '@/components/ui/amount';
import { AddressChip, Card, CardHeader, StatusPill } from '@/components/ui/primitives';
import { Countdown, Lifecycle, type Step } from './lifecycle';
import { useDepositStatus, useHashiConfig } from '@/hooks/use-hashi';
import { btcTxUrl, suiTxUrl } from '@/lib/config';

/**
 * Live progress for one submitted deposit.
 *
 * Timeline derived from `view.depositStatus`, which returns approval and
 * confirmable timestamps. The gap between "approved" and "mintable" is the
 * protocol's 10-minute safety window and it is the part users find most
 * confusing, so it gets its own step with a live countdown rather than being
 * folded into a generic "processing" state.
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
  const threshold = config?.bitcoinConfirmationThreshold ?? 6n;

  const steps: Step[] = [
    {
      key: 'recorded',
      title: 'Deposit recorded on Sui',
      detail: <AddressChip value={digest} href={suiTxUrl(digest)} lead={10} tail={6} />,
      state: 'done',
      timestampMs: info?.timestampMs ? Number(info.timestampMs) : null,
    },
    {
      key: 'confirming',
      title: `Confirming on Bitcoin`,
      detail: approvedAt
        ? 'Committee saw the required confirmations.'
        : `Waiting for ${threshold.toString()} signet confirmations. Signet targets a block every 10 minutes.`,
      state: expired ? 'failed' : approvedAt ? 'done' : 'active',
      timestampMs: null,
    },
    {
      key: 'approved',
      title: 'Approved by the committee',
      detail: approvedAt ? null : 'Threshold signature over the Bitcoin transaction.',
      state: expired ? 'pending' : approvedAt ? 'done' : 'pending',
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
        title="Deposit in progress"
        description={
          info?.btcTxid ? undefined : 'Reading status from the Hashi deposit queue'
        }
        action={
          expired ? (
            <StatusPill tone="danger">Expired</StatusPill>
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
