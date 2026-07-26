'use client';

import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useCurrentAccount } from '@mysten/dapp-kit';
import { suiClient } from '@/lib/sui/client';
import { assertHashiDeployment } from '@/lib/config';
import { getTracked } from '@/lib/tracked';

/** Poll only while the tab is visible — a hidden tab does not need fresh chain state. */
function visibleRefetch(intervalMs: number) {
  return () => (typeof document !== 'undefined' && document.hidden ? false : intervalMs);
}

/**
 * Governance parameters. Uses view.all() rather than the individual getters:
 * one round-trip and an internally consistent snapshot, which matters because
 * we render several of these together and a torn read would show a nonsensical
 * combination.
 */
export function useHashiConfig() {
  return useQuery({
    queryKey: ['hashi', 'config'],
    queryFn: async () => {
      const config = await suiClient.hashi.view.all();
      assertHashiDeployment({});
      return config;
    },
    staleTime: 60_000,
    refetchInterval: visibleRefetch(120_000),
  });
}

/** hBTC balance in satoshis, plus the coin object count. */
export function useHbtcBalance() {
  const account = useCurrentAccount();
  return useQuery({
    queryKey: ['hashi', 'balance', account?.address],
    queryFn: () => suiClient.hashi.view.balance(account!.address),
    enabled: Boolean(account?.address),
    refetchInterval: visibleRefetch(10_000),
  });
}

/**
 * SUI gas balance.
 *
 * Goes through our gRPC client, not dapp-kit's `useSuiClientQuery`. The testnet
 * fullnode (sui-node 1.76.0) now answers **404 on JSON-RPC**, so dapp-kit's
 * SuiJsonRpcClient cannot read anything — this query silently never resolved,
 * which left the gas tile as a skeleton forever and meant the low-gas warning
 * never once fired.
 *
 * This is the rule stated in docs/engineering-notes.md — our client owns every read —
 * which this one query had quietly broken.
 */
export function useSuiBalance() {
  const account = useCurrentAccount();
  return useQuery({
    queryKey: ['sui', 'balance', account?.address],
    enabled: Boolean(account?.address),
    refetchInterval: visibleRefetch(15_000),
    queryFn: async () => {
      const result = await suiClient.core.getBalance({
        owner: account!.address,
        coinType: '0x2::sui::SUI',
      });
      return BigInt(result.balance.balance);
    },
  });
}

/**
 * How an address holds a given coin: as discrete `Coin<T>` objects, as an
 * address balance, or both.
 *
 * Worth surfacing rather than hiding. hBTC is registered through Sui's
 * `coin_registry`, so it lands as an **address balance** and holders have zero
 * coin objects — which looks like a bug if you report the object count on its
 * own, and is a genuinely interesting property of newer Sui coins if you don't.
 */
export function useBalanceComposition(coinType: string) {
  const account = useCurrentAccount();
  return useQuery({
    queryKey: ['sui', 'composition', account?.address, coinType],
    enabled: Boolean(account?.address),
    refetchInterval: visibleRefetch(15_000),
    queryFn: async () => {
      const { balance } = await suiClient.core.getBalance({
        owner: account!.address,
        coinType,
      });
      return {
        total: BigInt(balance.balance),
        inCoinObjects: BigInt(balance.coinBalance ?? 0n),
        inAddressBalance: BigInt(balance.addressBalance ?? 0n),
      };
    },
  });
}

/** The user's unique P2TR deposit address. Deterministic per Sui address. */
export function useDepositAddress() {
  const account = useCurrentAccount();
  return useQuery({
    queryKey: ['hashi', 'depositAddress', account?.address],
    queryFn: () => suiClient.hashi.generateDepositAddress({ suiAddress: account!.address }),
    enabled: Boolean(account?.address),
    // Derivation is deterministic and depends only on protocol keys, so this
    // never needs refetching within a session.
    staleTime: Infinity,
  });
}

/**
 * Guardian withdrawal rate limiter.
 *
 * Kept in its own query so its failure is isolated: the guardian endpoint was
 * returning HTTP 464 during development, and that must not take down the rest
 * of the protocol status panel. `retry: false` so a hard-down guardian degrades
 * immediately instead of stalling the panel through a retry ladder.
 */
export function useGuardianStatus() {
  return useQuery({
    queryKey: ['hashi', 'guardian'],
    queryFn: () => suiClient.hashi.guardian.limiterStatus(),
    refetchInterval: visibleRefetch(60_000),
    retry: false,
  });
}

/** Unified deposit + withdrawal history. */
export function useTransactionHistory() {
  const account = useCurrentAccount();
  return useQuery({
    queryKey: ['hashi', 'history', account?.address],
    queryFn: () => suiClient.hashi.view.transactionHistory(account!.address),
    enabled: Boolean(account?.address),
    refetchInterval: visibleRefetch(20_000),
  });
}

/**
 * Every deposit this address has recorded, keyed by Bitcoin txid.
 *
 * Chain first, localStorage second — and that order matters. An earlier version
 * derived in-flight state from localStorage alone, so clearing site data (or
 * opening the app in another browser, or on a phone) lost track of a deposit
 * that was sitting on-chain the whole time and fully queryable. The button to
 * record it went live again, inviting a duplicate.
 *
 * The chain half of that has a hole we do not control, and it is worth naming
 * precisely rather than discovering it again from a bug report. A deposit that
 * is RECORDED BUT NOT YET APPROVED is not queryable on Sui testnet at all:
 *
 *   - `user_requests` only receives a request id once it has been processed,
 *     so the bag read that backs `transactionHistory` cannot see it (verified
 *     against live pending requests — none appear in their sender's bag)
 *   - the SDK's fallback for exactly this gap is a GraphQL events query, and
 *     every Sui testnet GraphQL endpoint is gone: fullnode.testnet.sui.io
 *     /graphql answers 404 and sui-testnet.mystenlabs.com no longer resolves.
 *     The SDK swallows that failure in a bare `catch {}`
 *   - JSON-RPC `suix_queryTransactionBlocks` / `suix_queryEvents` also 404
 *   - `findUsedUtxos` reports the UTXO as unused until the committee approves
 *
 * So for the ~30-90 minutes between recording and approval, localStorage is not
 * an optimisation, it is the only record. Clearing site data in that window
 * genuinely loses the Sui digest, and nothing here can recover it. Everything
 * else — the deposit itself, its confirmations, whether it has been bridged —
 * is still read live from Bitcoin and Sui and survives fine.
 */
export function useRecordedDeposits() {
  const account = useCurrentAccount();
  const { data: history } = useTransactionHistory();

  return useMemo(() => {
    const byTxid = new Map<string, string>();

    // Local cache: covers indexer lag immediately after submitting.
    if (account) {
      for (const op of getTracked(account.address)) {
        if (op.kind === 'deposit') byTxid.set(strip0x(op.btcTxid), op.suiDigest);
      }
    }

    // Chain: authoritative, and survives cleared storage or a different device.
    for (const item of history ?? []) {
      if (item.kind === 'deposit') byTxid.set(strip0x(item.btcTxid), item.suiTxDigest);
    }

    return byTxid;
  }, [account, history]);
}

function strip0x(value: string) {
  return value.replace(/^0x/, '');
}

/** Worst-case withdrawal fee breakdown. */
export function useWithdrawalFees() {
  const account = useCurrentAccount();
  return useQuery({
    queryKey: ['hashi', 'withdrawalFees', account?.address],
    queryFn: () => suiClient.hashi.view.withdrawalFees(account?.address),
    refetchInterval: visibleRefetch(60_000),
  });
}

/** Live status of a submitted deposit, polled until terminal. */
export function useDepositStatus(digest: string | null) {
  return useQuery({
    queryKey: ['hashi', 'depositStatus', digest],
    queryFn: () => suiClient.hashi.view.depositStatus(digest!),
    enabled: Boolean(digest),
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      if (status === 'confirmed' || status === 'expired') return false;
      return typeof document !== 'undefined' && document.hidden ? false : 15_000;
    },
  });
}

/** Live status of a submitted withdrawal, polled until terminal. */
export function useWithdrawalStatus(digest: string | null) {
  return useQuery({
    queryKey: ['hashi', 'withdrawalStatus', digest],
    queryFn: () => suiClient.hashi.view.withdrawalStatus(digest!),
    enabled: Boolean(digest),
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      if (status === 'Confirmed' || status === 'cancelled') return false;
      return typeof document !== 'undefined' && document.hidden ? false : 15_000;
    },
  });
}
