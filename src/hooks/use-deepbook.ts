'use client';

import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useCurrentAccount } from '@mysten/dapp-kit';
import { Transaction } from '@mysten/sui/transactions';
import {
  MANAGER_KEY,
  QUOTE_KEY,
  buildPoolMap,
  getDeepbookClient,
} from '@/lib/deepbook/client';
import { useSeriesRegistry } from '@/hooks/use-options';

function visibleRefetch(intervalMs: number) {
  return () => (typeof document !== 'undefined' && document.hidden ? false : intervalMs);
}

/**
 * The user's BalanceManager, discovered on chain.
 *
 * Chain first, and only chain. An earlier iteration of the bridge learned this
 * the expensive way with deposits: state cached in localStorage looks
 * authoritative right up until the user opens the app on their phone, at which
 * point the app offers to create a second BalanceManager they do not need and
 * cannot easily consolidate. `getBalanceManagerIds` answers the question
 * properly, so nothing is cached.
 */
export function useBalanceManager() {
  const account = useCurrentAccount();
  const { data: registry } = useSeriesRegistry();
  const definitions = registry ?? [];

  return useQuery({
    queryKey: ['deepbook', 'balanceManager', account?.address],
    enabled: Boolean(account?.address),
    staleTime: 10_000,
    queryFn: async () => {
      const client = getDeepbookClient(account!.address, null, definitions);
      const ids = await client.deepbook.getBalanceManagerIds(account!.address);
      return ids.length > 0 ? ids[0] : null;
    },
  });
}

/** A DeepBook client bound to the connected wallet and its manager. */
export function useDeepbook() {
  const account = useCurrentAccount();
  const { data: managerId } = useBalanceManager();
  const { data: registry } = useSeriesRegistry();
  const definitions = useMemo(() => registry ?? [], [registry]);

  return useMemo(() => {
    if (!account?.address) return null;
    return getDeepbookClient(account.address, managerId ?? null, definitions);
  }, [account?.address, managerId, definitions]);
}

/** Does this pool key exist in our pool map? */
export function usePoolExists(poolKey: string | null) {
  const { data: registry } = useSeriesRegistry();
  const series = useMemo(() => registry ?? [], [registry]);
  return useMemo(
    () => (poolKey ? Boolean(buildPoolMap(series)[poolKey]) : false),
    [poolKey, series],
  );
}

export interface BookLevel {
  price: number;
  quantity: number;
}

export interface OrderBookSnapshot {
  bids: BookLevel[];
  asks: BookLevel[];
  mid: number | null;
  spread: number | null;
}

/**
 * Live order book for a pool.
 *
 * `getLevel2TicksFromMid` rather than two `getLevel2Range` calls: one
 * round-trip, and both sides are read at the same instant, so the spread on
 * screen is a spread that actually existed.
 */
export function useOrderBook(poolKey: string | null, ticks = 12) {
  const client = useDeepbook();
  const exists = usePoolExists(poolKey);

  return useQuery<OrderBookSnapshot>({
    queryKey: ['deepbook', 'book', poolKey, ticks],
    enabled: Boolean(client) && Boolean(poolKey) && exists,
    refetchInterval: visibleRefetch(5_000),
    queryFn: async () => {
      const level2 = await client!.deepbook.getLevel2TicksFromMid(poolKey!, ticks);

      const bids: BookLevel[] = level2.bid_prices.map((price, index) => ({
        price,
        quantity: level2.bid_quantities[index] ?? 0,
      }));
      const asks: BookLevel[] = level2.ask_prices.map((price, index) => ({
        price,
        quantity: level2.ask_quantities[index] ?? 0,
      }));

      const bestBid = bids.length > 0 ? Math.max(...bids.map((level) => level.price)) : null;
      const bestAsk = asks.length > 0 ? Math.min(...asks.map((level) => level.price)) : null;

      return {
        bids: bids.sort((a, b) => b.price - a.price),
        asks: asks.sort((a, b) => a.price - b.price),
        // A one-sided book has no mid. Inventing one from the single side
        // would put a confident number on screen that means nothing.
        mid: bestBid !== null && bestAsk !== null ? (bestBid + bestAsk) / 2 : null,
        spread: bestBid !== null && bestAsk !== null ? bestAsk - bestBid : null,
      };
    },
  });
}

/** Open orders for the connected wallet's manager on a pool. */
export function useOpenOrders(poolKey: string | null) {
  const client = useDeepbook();
  const { data: managerId } = useBalanceManager();
  const exists = usePoolExists(poolKey);

  return useQuery({
    queryKey: ['deepbook', 'openOrders', poolKey, managerId],
    enabled: Boolean(client) && Boolean(poolKey) && Boolean(managerId) && exists,
    refetchInterval: visibleRefetch(6_000),
    queryFn: () => client!.deepbook.getAccountOrderDetails(poolKey!, MANAGER_KEY),
  });
}

/** Balances sitting inside the BalanceManager, which is not the same as the wallet. */
export function useManagerBalance(coinKey: string) {
  const client = useDeepbook();
  const { data: managerId } = useBalanceManager();

  return useQuery({
    queryKey: ['deepbook', 'managerBalance', managerId, coinKey],
    enabled: Boolean(client) && Boolean(managerId),
    refetchInterval: visibleRefetch(10_000),
    queryFn: () => client!.deepbook.checkManagerBalance(MANAGER_KEY, coinKey),
  });
}

// ── Transaction builders ──────────────────────────────────────────────────

/**
 * Create and share a BalanceManager.
 *
 * DeepBook's steepest UX cliff, and treated here as a first-class step rather
 * than a modal afterthought: a user with no manager cannot place a single
 * order, and the error they get if they try does not say so.
 */
export function buildCreateBalanceManager(client: NonNullable<ReturnType<typeof useDeepbook>>) {
  const tx = new Transaction();
  tx.add(client.deepbook.balanceManager.createAndShareBalanceManager());
  return tx;
}

export function buildDeposit(
  client: NonNullable<ReturnType<typeof useDeepbook>>,
  coinKey: string,
  amount: number,
) {
  const tx = new Transaction();
  tx.add(client.deepbook.balanceManager.depositIntoManager(MANAGER_KEY, coinKey, amount));
  return tx;
}

export function buildWithdrawAll(
  client: NonNullable<ReturnType<typeof useDeepbook>>,
  coinKey: string,
  recipient: string,
) {
  const tx = new Transaction();
  tx.add(client.deepbook.balanceManager.withdrawAllFromManager(MANAGER_KEY, coinKey, recipient));
  return tx;
}

/**
 * Place a limit order.
 *
 * `price` and `quantity` are **human units** — dollars per option token and
 * whole option tokens. The SDK scales them internally with the coin scalars
 * from our `CoinMap`. Passing pre-scaled integers here places an order 10^6
 * away from where it was meant to go, and it will happily rest there.
 *
 * `payWithDeep` defaults to false. DEEP-denominated fees are 20% cheaper, but
 * they require the user to be holding DEEP, and "your order failed because you
 * do not have a token you have never heard of" is not a trade-off worth 20% of
 * a fee on testnet.
 */
export function buildLimitOrder(
  client: NonNullable<ReturnType<typeof useDeepbook>>,
  {
    poolKey,
    price,
    quantity,
    isBid,
    payWithDeep = false,
  }: {
    poolKey: string;
    price: number;
    quantity: number;
    isBid: boolean;
    payWithDeep?: boolean;
  },
) {
  const tx = new Transaction();
  tx.add(
    client.deepbook.deepBook.placeLimitOrder({
      poolKey,
      balanceManagerKey: MANAGER_KEY,
      // Unique per order, and the only thing tying a UI action to a fill.
      clientOrderId: String(Date.now()),
      price,
      quantity,
      isBid,
      payWithDeep,
    }),
  );
  return tx;
}

export function buildCancelAll(
  client: NonNullable<ReturnType<typeof useDeepbook>>,
  poolKey: string,
) {
  const tx = new Transaction();
  tx.add(client.deepbook.deepBook.cancelAllOrders(poolKey, MANAGER_KEY));
  return tx;
}

/** Sweep filled proceeds out of the pool and back into the manager. */
export function buildWithdrawSettled(
  client: NonNullable<ReturnType<typeof useDeepbook>>,
  poolKey: string,
) {
  const tx = new Transaction();
  tx.add(client.deepbook.deepBook.withdrawSettledAmounts(poolKey, MANAGER_KEY));
  return tx;
}

export { MANAGER_KEY, QUOTE_KEY };
