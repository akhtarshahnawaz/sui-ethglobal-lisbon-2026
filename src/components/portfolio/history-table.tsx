'use client';

import { witnessProgramToAddress } from '@mysten/hashi';
import type { TransactionHistoryItem } from '@mysten/hashi';
import { ArrowDownLeft, ArrowUpRight, History } from 'lucide-react';
import { Amount } from '@/components/ui/amount';
import {
  AddressChip,
  EmptyState,
  Skeleton,
  StatusPill,
  type Tone,
} from '@/components/ui/primitives';
import { ErrorNotice } from '@/components/ui/error-notice';
import { formatRelative, formatTimestamp } from '@/lib/format';
import { normaliseError } from '@/lib/errors';
import { BITCOIN_NETWORK, btcAddressUrl, btcTxUrl, suiTxUrl } from '@/lib/config';
import { useTransactionHistory } from '@/hooks/use-hashi';

const WITHDRAWAL_TONE: Record<string, Tone> = {
  Requested: 'pending',
  Approved: 'pending',
  Processing: 'active',
  Signed: 'active',
  Confirmed: 'success',
  cancelled: 'neutral',
};

export function HistoryTable() {
  const { data, isLoading, isError, error } = useTransactionHistory();

  if (isLoading) {
    return (
      <div className="space-y-px p-2">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-12 w-full rounded" />
        ))}
      </div>
    );
  }

  if (isError) {
    return (
      <div className="p-5">
        <ErrorNotice error={normaliseError(error)} />
      </div>
    );
  }

  if (!data || data.length === 0) {
    return (
      <EmptyState
        icon={<History className="size-4" />}
        title="No transactions yet"
        description="Deposits and withdrawals will appear here once you have bridged something."
      />
    );
  }

  return (
    <>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-left">
          <thead>
            <tr className="border-line-subtle border-b">
              <th className="text-fg-muted px-5 py-2.5 text-[13px] font-medium">Type</th>
              <th className="text-fg-muted px-5 py-2.5 text-right text-[13px] font-medium">
                Amount
              </th>
              <th className="text-fg-muted px-5 py-2.5 text-[13px] font-medium">Status</th>
              <th className="text-fg-muted px-5 py-2.5 text-[13px] font-medium">Bitcoin</th>
              <th className="text-fg-muted px-5 py-2.5 text-[13px] font-medium">Sui</th>
              <th className="text-fg-muted px-5 py-2.5 text-right text-[13px] font-medium">When</th>
            </tr>
          </thead>
          <tbody>
            {data.map((item) => (
              <Row key={`${item.kind}-${item.requestId}-${item.suiTxDigest}`} item={item} />
            ))}
          </tbody>
        </table>
      </div>

      {/*
        Documented SDK behaviour: confirmed items come from the on-chain index,
        while in-flight deposits are discovered through Sui GraphQL. If GraphQL
        is unavailable the call still succeeds and simply returns less — so the
        absence of a recent deposit is not necessarily an error, and saying so
        is better than letting someone conclude their coins vanished.
      */}
      <p className="border-line-subtle text-fg-subtle border-t px-5 py-3 text-[12px] leading-4">
        Confirmed transfers come from the on-chain index; deposits still in flight are read from Sui
        GraphQL. If a very recent deposit is missing here, it is still tracked on the Bridge page.
      </p>
    </>
  );
}

function Row({ item }: { item: TransactionHistoryItem }) {
  const isDeposit = item.kind === 'deposit';
  const timestamp = Number(item.timestampMs);

  let destination: string | null = null;
  if (!isDeposit && item.bitcoinAddress) {
    try {
      destination = witnessProgramToAddress(item.bitcoinAddress, BITCOIN_NETWORK);
    } catch {
      destination = null;
    }
  }

  // Deposits always carry a txid; withdrawals only once the payout is broadcast.
  const cleanTxid = item.btcTxid ? item.btcTxid.replace(/^0x/, '') : null;

  return (
    <tr className="border-line-subtle hover:bg-hover/50 border-b transition-colors last:border-b-0">
      <td className="px-5 py-3">
        <span className="flex items-center gap-2 text-[13px]">
          <span
            className={
              isDeposit
                ? 'flex size-6 items-center justify-center rounded-full bg-[--color-positive]/12 text-[--color-positive]'
                : 'flex size-6 items-center justify-center rounded-full bg-[--color-btc-muted] text-[--color-btc]'
            }
          >
            {isDeposit ? (
              <ArrowDownLeft className="size-3.5" />
            ) : (
              <ArrowUpRight className="size-3.5" />
            )}
          </span>
          {isDeposit ? 'Deposit' : 'Withdrawal'}
        </span>
      </td>

      <td className="px-5 py-3 text-right">
        <Amount
          sats={isDeposit ? item.amountSats : item.btcAmountSats}
          unit={isDeposit ? 'hBTC' : 'BTC'}
          size="sm"
        />
      </td>

      <td className="px-5 py-3">
        {isDeposit ? (
          item.approved ? (
            <StatusPill tone="success">Minted</StatusPill>
          ) : (
            <StatusPill tone="pending" pulse>
              Confirming
            </StatusPill>
          )
        ) : (
          <StatusPill tone={WITHDRAWAL_TONE[item.status] ?? 'neutral'}>{item.status}</StatusPill>
        )}
      </td>

      <td className="px-5 py-3">
        {cleanTxid ? (
          <AddressChip value={cleanTxid} href={btcTxUrl(cleanTxid)} tone="btc" lead={8} tail={6} />
        ) : destination ? (
          <AddressChip
            value={destination}
            href={btcAddressUrl(destination)}
            tone="btc"
            lead={8}
            tail={6}
          />
        ) : (
          <span className="text-fg-subtle text-[12px]">—</span>
        )}
      </td>

      <td className="px-5 py-3">
        <AddressChip value={item.suiTxDigest} href={suiTxUrl(item.suiTxDigest)} lead={8} tail={5} />
      </td>

      <td className="px-5 py-3 text-right">
        <span className="tnum text-fg-subtle text-[12px]" title={formatTimestamp(timestamp)}>
          {formatRelative(timestamp)}
        </span>
      </td>
    </tr>
  );
}
