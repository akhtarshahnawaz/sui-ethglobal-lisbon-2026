'use client';

import { useQuery } from '@tanstack/react-query';
import { useCurrentAccount, useSuiClientQuery } from '@mysten/dapp-kit';
import { suiClient } from '@/lib/sui/client';
import { assertHashiDeployment } from '@/lib/config';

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

/** SUI gas balance, read through dapp-kit's client since it is not Hashi state. */
export function useSuiBalance() {
  const account = useCurrentAccount();
  return useSuiClientQuery(
    'getBalance',
    { owner: account?.address ?? '' },
    { enabled: Boolean(account?.address), refetchInterval: 15_000 },
  );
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
