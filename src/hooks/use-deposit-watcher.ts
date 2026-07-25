'use client';

import { useQuery } from '@tanstack/react-query';
import { useCurrentAccount } from '@mysten/dapp-kit';
import {
  fetchDepositCandidates,
  fetchTxConfirmations,
  groupByTxid,
  type DepositCandidate,
} from '@/lib/bitcoin/mempool';
import { suiClient } from '@/lib/sui/client';
import { useDepositAddress } from './use-hashi';

export interface DepositGroup {
  /** Display-order txid. */
  txid: string;
  outputs: DepositCandidate[];
  totalSats: bigint;
  confirmations: number;
  /** True once any output of this transaction has already been bridged. */
  alreadyUsed: boolean;
}

/**
 * Watches the user's deposit address for inbound Bitcoin.
 *
 * Groups outputs by transaction because a single funding tx can pay the deposit
 * address more than once and the SDK batches those into one atomic PTB.
 *
 * Also pre-flights every candidate against `findUsedUtxos`. Re-submitting a
 * consumed UTXO aborts on-chain, and letting someone sign a transaction we
 * already know will fail is the exact failure this check exists to prevent.
 */
/**
 * Live confirmation count for one transaction, for the progress timeline.
 *
 * Stops polling once the count clears the threshold, since the only thing that
 * moves after that is committee approval, which is read from Sui instead.
 */
export function useTxConfirmations(txid: string | null | undefined, threshold: number) {
  return useQuery({
    queryKey: ['btc', 'confirmations', txid],
    enabled: Boolean(txid),
    queryFn: () => fetchTxConfirmations(txid!),
    refetchInterval: (query) => {
      if (typeof document !== 'undefined' && document.hidden) return false;
      const count = query.state.data?.confirmations ?? 0;
      return count >= threshold ? false : 60_000;
    },
  });
}

export function useDepositWatcher() {
  const account = useCurrentAccount();
  const { data: depositAddress } = useDepositAddress();

  return useQuery({
    queryKey: ['btc', 'watch', depositAddress],
    enabled: Boolean(depositAddress && account?.address),
    refetchInterval: () =>
      typeof document !== 'undefined' && document.hidden ? false : 20_000,
    queryFn: async (): Promise<DepositGroup[]> => {
      const candidates = await fetchDepositCandidates(depositAddress!);
      if (candidates.length === 0) return [];

      const usage = await suiClient.hashi.view.findUsedUtxos(
        candidates.map((c) => ({ txid: `0x${c.txid}`, vout: c.vout })),
      );
      const usedKeys = new Set(
        usage.filter((u) => u.isUsed).map((u) => `${u.utxoId.txid}:${u.utxoId.vout}`),
      );

      return [...groupByTxid(candidates).entries()].map(([txid, outputs]): DepositGroup => {
        const alreadyUsed = outputs.some((o) => usedKeys.has(`0x${o.txid}:${o.vout}`));
        return {
          txid,
          outputs,
          totalSats: outputs.reduce((sum, o) => sum + o.amountSats, 0n),
          // Outputs of one transaction share a confirmation count.
          confirmations: outputs[0]?.confirmations ?? 0,
          alreadyUsed,
        };
      });
    },
  });
}
