'use client';

import { useCallback } from 'react';
import { useCurrentAccount, useSignAndExecuteTransaction } from '@mysten/dapp-kit';
import type { Transaction } from '@mysten/sui/transactions';
import { fromBase64 } from '@mysten/sui/utils';
import { suiClient } from './client';

/**
 * The bridge between dapp-kit (which owns the wallet) and our grpc client
 * (which owns everything else).
 *
 * Both directions of the boundary have to be handled explicitly, because
 * dapp-kit's own client is a `SuiJsonRpcClient` and testnet fullnodes answer
 * **404 on JSON-RPC** — it cannot read anything.
 *
 * **Outbound (build).** A transaction is not inert. Serializing it runs
 * resolution plugins, and `requestWithdrawal` uses `tx.balance()`, which has to
 * look up the sender's hBTC to source a `Balance<BTC>`. Left to dapp-kit that
 * lookup went to JSON-RPC and threw `Unexpected status code: 404` at the moment
 * of signing. So we resolve and serialize here, against gRPC, and hand the
 * wallet a finished transaction with nothing left to look up.
 *
 * The deposit flow never hit this: it is pure Move calls with no coin input,
 * so it had nothing to resolve.
 *
 * **Inbound (execute).** dapp-kit returns signed bytes and we submit them
 * ourselves, keeping one submission path and one source of truth for effects
 * and events — which matters because we parse WithdrawalRequested out of it.
 */
export function useExecuteTransaction() {
  const account = useCurrentAccount();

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
    async (transaction: Transaction) => {
      if (!account) throw new Error('Connect your wallet first.');

      // Resolution needs to know whose balance to draw from, and dapp-kit only
      // sets the sender later — by which point resolution has already run.
      transaction.setSenderIfNotSet(account.address);

      // Serialize against gRPC. Passing a string rather than a Transaction
      // means dapp-kit has nothing left to resolve with its dead JSON-RPC client.
      const resolved = await transaction.toJSON({ client: suiClient });

      return mutateAsync({ transaction: resolved });
    },
    [mutateAsync, account],
  );

  return { execute, isPending };
}
