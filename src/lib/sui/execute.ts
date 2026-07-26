'use client';

import { useCallback } from 'react';
import { useCurrentAccount, useSignAndExecuteTransaction } from '@mysten/dapp-kit';
import type { Transaction } from '@mysten/sui/transactions';
import { fromBase64 } from '@mysten/sui/utils';
import { suiClient } from './client';

const SUI_COIN_TYPE = '0x2::sui::SUI';
/** Enough to fund anything here, and few enough to keep the transaction small. */
const MAX_GAS_COINS = 8;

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
 *
 * **Gas.** Also ours, and for a reason that only shows up on the second
 * transaction. Submitting the signed bytes directly means the wallet never
 * observes the result: dapp-kit 1.1.9 does not call `reportTransactionEffects`,
 * so nothing tells the wallet its gas coin was just spent. It then signs the
 * next transaction against the version it still believes in and the node
 * rejects it with "object … is unavailable for consumption, current version
 * …". Picking the gas coin here, from a read issued moments before signing,
 * removes the wallet's stale view from the path entirely.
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

      // Pin the gas coins from a fresh read, unless the caller already chose.
      // Every SUI coin is offered rather than one: gas smashing consolidates
      // them, so this both funds the transaction and keeps the account from
      // fragmenting into dust that later cannot pay for anything.
      if (!transaction.getData().gasData.payment) {
        const { objects } = await suiClient.core.listCoins({
          owner: account.address,
          coinType: SUI_COIN_TYPE,
          limit: MAX_GAS_COINS,
        });

        if (objects.length === 0) {
          throw new Error(
            'No SUI in this account to pay for gas. Fund it from the testnet faucet and try again.',
          );
        }

        transaction.setGasPayment(
          objects.map((coin) => ({
            objectId: coin.objectId,
            version: coin.version,
            digest: coin.digest,
          })),
        );
      }

      // Serialize against gRPC. Passing a string rather than a Transaction
      // means dapp-kit has nothing left to resolve with its dead JSON-RPC client.
      const resolved = await transaction.toJSON({ client: suiClient });

      return mutateAsync({ transaction: resolved });
    },
    [mutateAsync, account],
  );

  return { execute, isPending };
}
