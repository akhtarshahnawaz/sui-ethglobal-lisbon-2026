'use client';

import { useMemo } from 'react';
import { useQueries, useQuery } from '@tanstack/react-query';
import { useCurrentAccount } from '@mysten/dapp-kit';
import { suiClient } from '@/lib/sui/client';
import {
  readPriceFeed,
  readSeries,
  readVault,
  readWriterPositions,
} from '@/lib/sui/satoshiflow';
import {
  deployedSeries,
  isDeployed,
  optionCoinType,
  seriesByKey,
  type SeriesKey,
} from '@/lib/options/config';
import type { OnChainSeries } from '@/lib/options/series';

function visibleRefetch(intervalMs: number) {
  return () => (typeof document !== 'undefined' && document.hidden ? false : intervalMs);
}

/**
 * Every deployed series, in one query.
 *
 * Batched rather than one query per series because the series selector shows
 * all four side by side and a torn read would let two of them disagree about
 * what time it is — which, on a page whose whole job is comparing expiries, is
 * exactly the wrong thing to be vague about.
 */
export function useSeriesList() {
  const definitions = deployedSeries();

  return useQuery({
    queryKey: ['satoshiflow', 'series', definitions.map((s) => s.objectId)],
    enabled: isDeployed() && definitions.length > 0,
    refetchInterval: visibleRefetch(15_000),
    queryFn: () =>
      Promise.all(
        definitions.map(async (definition) => ({
          definition,
          series: await readSeries(definition.objectId),
        })),
      ),
  });
}

export function useSeries(key: SeriesKey | null) {
  const { data, ...rest } = useSeriesList();
  const found = useMemo(
    () => (key ? (data ?? []).find((entry) => entry.definition.key === key) : undefined),
    [data, key],
  );
  return { ...rest, data: found };
}

/**
 * The settlement price feed.
 *
 * Also the app's spot price. Using the same number for the quoted premium and
 * for settlement is a deliberate choice: a UI that prices against one source
 * and settles against another will, sooner or later, show a writer a payoff
 * that does not happen.
 */
export function usePriceFeed() {
  return useQuery({
    queryKey: ['satoshiflow', 'priceFeed'],
    enabled: isDeployed(),
    queryFn: readPriceFeed,
    refetchInterval: visibleRefetch(15_000),
  });
}

export function useVaultSnapshot() {
  return useQuery({
    queryKey: ['satoshiflow', 'vault'],
    enabled: isDeployed(),
    queryFn: readVault,
    refetchInterval: visibleRefetch(20_000),
  });
}

/** The connected wallet's writer positions across every series. */
export function useWriterPositions() {
  const account = useCurrentAccount();
  const definitions = deployedSeries();

  return useQuery({
    queryKey: ['satoshiflow', 'positions', account?.address],
    enabled: Boolean(account?.address) && isDeployed() && definitions.length > 0,
    queryFn: () => readWriterPositions(account!.address, definitions),
    refetchInterval: visibleRefetch(15_000),
  });
}

/**
 * Option tokens the wallet holds, per series — the holder side of the book.
 *
 * `useQueries` rather than one batched call because these are plain coin
 * balances on unrelated types, and a single slow series should not hold up the
 * other three.
 */
export function useOptionBalances() {
  const account = useCurrentAccount();
  const definitions = deployedSeries();

  const results = useQueries({
    queries: definitions.map((definition) => ({
      queryKey: ['satoshiflow', 'optionBalance', account?.address, definition.key],
      enabled: Boolean(account?.address) && isDeployed(),
      refetchInterval: visibleRefetch(15_000),
      queryFn: async () => {
        const { balance } = await suiClient.core.getBalance({
          owner: account!.address,
          coinType: optionCoinType(definition),
        });
        return BigInt(balance.balance);
      },
    })),
  });

  return useMemo(() => {
    const balances = new Map<SeriesKey, bigint>();
    definitions.forEach((definition, index) => {
      balances.set(definition.key, results[index]?.data ?? 0n);
    });
    return {
      balances,
      isLoading: results.some((result) => result.isLoading),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [results.map((r) => String(r.data)).join(','), results.map((r) => r.isLoading).join(',')]);
}

/** Convenience: series entry plus its definition, keyed for a detail view. */
export function useSeriesEntry(key: SeriesKey) {
  const definition = seriesByKey(key);
  const { data, isLoading, error } = useSeries(key);
  return { definition, series: data?.series as OnChainSeries | undefined, isLoading, error };
}
