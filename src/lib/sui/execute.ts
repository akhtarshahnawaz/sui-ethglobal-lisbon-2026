'use client';

import { useCallback } from 'react';
import { useSignAndExecuteTransaction } from '@mysten/dapp-kit';
import type { Transaction } from '@mysten/sui/transactions';
import { fromBase64 } from '@mysten/sui/utils';
import { suiClient } from './client';

/**
 * The bridge between dapp-kit (which owns the wallet) and our grpc client
 * (which owns everything else).
 *
 * `useSignAndExecuteTransaction` accepts a custom `execute` callback: dapp-kit
 * obtains the signature from the wallet, then hands us the signed bytes and we
 * submit them through our own client. That keeps a single submission path and
 * a single source of truth for effects and events, which matters because we
 * parse the WithdrawalRequested event out of the response.
 */
export function useExecuteTransaction() {
  const { mutateAsync, isPending } = useSignAndExecuteTransaction({
    execute: async ({ bytes, signature }) => {
      // dapp-kit hands back base64; the grpc client wants raw bytes.
      const result = await suiClient.core.executeTransaction({
        transaction: fromBase64(bytes),
        signatures: [signature],
      });
      if (result.$kind !== 'Transaction') {
        throw new Error(
          `Transaction failed on execution: ${JSON.stringify(result.FailedTransaction)}`,
        );
      }
      return result.Transaction;
    },
  });

  const execute = useCallback(
    async (transaction: Transaction) => mutateAsync({ transaction }),
    [mutateAsync],
  );

  return { execute, isPending };
}
