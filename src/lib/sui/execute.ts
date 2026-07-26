'use client';

import { useCallback } from 'react';
import { useCurrentAccount, useSignAndExecuteTransaction } from '@mysten/dapp-kit';
import type { Transaction } from '@mysten/sui/transactions';
import { fromBase64 } from '@mysten/sui/utils';
import { suiClient } from './client';

const SUI_COIN_TYPE = '0x2::sui::SUI';
/** Enough to fund anything here, and few enough to keep the transaction small. */
const MAX_GAS_COINS = 8;
/** How long to wait for a fullnode to catch up with a transaction it just ran. */
const VISIBILITY_TIMEOUT_MS = 8_000;
const VISIBILITY_POLL_MS = 250;

interface GasRef {
  objectId: string;
  version: string;
  digest: string;
}

/**
 * The gas coin each account should spend next, taken from the last
 * transaction's effects.
 *
 * Reading it back from the node instead does not work reliably: execution
 * returns before the fullnode's object index has caught up, so a read issued
 * straight afterwards can still answer with the version that was just spent.
 * The effects, in contrast, state the new version as a fact. Keyed by address
 * because two accounts have unrelated coins.
 */
const nextGas = new Map<string, GasRef>();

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
 * **Inbound (execute).** dapp-kit returns signed bytes and we submit them
 * ourselves, keeping one submission path and one source of truth for effects
 * and events.
 *
 * **Gas.** Also ours, and this is the subtle one. Submitting the bytes
 * ourselves means the wallet never observes the result — dapp-kit 1.1.9 does
 * not call `reportTransactionEffects` — so left alone it signs the next
 * transaction against a coin version that no longer exists. Choosing the coin
 * here fixes that, but only if the version is right, and a read taken straight
 * after the previous transaction can still return the spent one. So the next
 * version is carried forward from the previous transaction's effects, which
 * are authoritative the moment they exist.
 *
 * **Waiting.** Execution returning is not the same as the fullnode being able
 * to answer questions about it. Callers invalidate their queries as soon as
 * this resolves, and without a wait those refetches race the indexer and come
 * back with pre-transaction state — which is why a freshly written position
 * only appeared after a manual refresh.
 */
export function useExecuteTransaction() {
  const account = useCurrentAccount();

  const owner = account?.address ?? '';

  const { mutateAsync, isPending } = useSignAndExecuteTransaction({
    execute: async ({ bytes, signature }) => {
      const result = await suiClient.core.executeTransaction({
        // dapp-kit hands back base64; the grpc client wants raw bytes.
        transaction: fromBase64(bytes),
        signatures: [signature],
        include: { effects: true, events: true, objectTypes: true },
      });

      if (result.$kind !== 'Transaction') {
        throw new Error(
          `Transaction failed on execution: ${JSON.stringify(result.FailedTransaction)}`,
        );
      }

      const outcome = result.Transaction;
      const status = outcome.status;
      if (status && status.success === false) {
        throw new Error(`Transaction reverted: ${JSON.stringify(status.error)}`);
      }

      rememberGas(owner, outcome.effects?.gasObject);
      await waitUntilVisible(outcome.digest);

      return outcome;
    },
  });

  const execute = useCallback(
    async (transaction: Transaction) => {
      if (!account) throw new Error('Connect your wallet first.');

      // Resolution needs to know whose balance to draw from, and dapp-kit only
      // sets the sender later — by which point resolution has already run.
      transaction.setSenderIfNotSet(account.address);

      if (!transaction.getData().gasData.payment) {
        transaction.setGasPayment(await gasPaymentFor(account.address));
      }

      // Serialize against gRPC. Passing a string rather than a Transaction
      // means dapp-kit has nothing left to resolve with its dead JSON-RPC client.
      const resolved = await transaction.toJSON({ client: suiClient });

      try {
        return await mutateAsync({ transaction: resolved });
      } catch (error) {
        // A stale gas coin is recoverable, but only once and only by
        // forgetting what we thought we knew — a second attempt with the same
        // reference would fail identically.
        if (isStaleObjectError(error)) nextGas.delete(account.address);
        throw error;
      }
    },
    [mutateAsync, account],
  );

  return { execute, isPending };
}

/** The gas coins to spend: last transaction's output if known, else a fresh read. */
async function gasPaymentFor(owner: string): Promise<GasRef[]> {
  const carried = nextGas.get(owner);
  if (carried) return [carried];

  const { objects } = await suiClient.core.listCoins({
    owner,
    coinType: SUI_COIN_TYPE,
    limit: MAX_GAS_COINS,
  });

  if (objects.length === 0) {
    throw new Error(
      'No SUI in this account to pay for gas. Fund it from the testnet faucet and try again.',
    );
  }

  // Every coin rather than one: gas smashing consolidates them, which funds the
  // transaction and stops the account fragmenting into dust that later cannot
  // pay for anything.
  return objects.map((coin) => ({
    objectId: coin.objectId,
    version: coin.version,
    digest: coin.digest,
  }));
}

/**
 * Carry the gas coin's new version forward.
 *
 * Gas smashing collapses the payment into a single coin, so one reference is
 * the whole story for the next transaction.
 */
function rememberGas(
  owner: string,
  gasObject:
    | { objectId: string; outputVersion: string | null; outputDigest: string | null }
    | null
    | undefined,
) {
  if (!gasObject?.outputVersion || !gasObject.outputDigest) {
    // Without a usable reference, forget rather than keep a spent one.
    nextGas.delete(owner);
    return;
  }

  nextGas.set(owner, {
    objectId: gasObject.objectId,
    version: gasObject.outputVersion,
    digest: gasObject.outputDigest,
  });
}

/**
 * Block until the fullnode can answer for this digest.
 *
 * Bounded, and it resolves rather than throwing on timeout: a transaction that
 * executed is not a failure just because the indexer is slow, and turning a
 * successful write into an error message would be worse than a stale panel.
 */
async function waitUntilVisible(digest: string): Promise<void> {
  const deadline = Date.now() + VISIBILITY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    try {
      await suiClient.core.getTransaction({ digest });
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, VISIBILITY_POLL_MS));
    }
  }
}

function isStaleObjectError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '');
  // The node's phrasing arrives percent-encoded through the grpc-web transport.
  const decoded = safeDecode(message);
  return decoded.includes('unavailable for consumption') || decoded.includes('needs to be rebuilt');
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}
