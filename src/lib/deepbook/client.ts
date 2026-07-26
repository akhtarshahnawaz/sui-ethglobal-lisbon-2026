/**
 * The DeepBook client, and the coin registry that makes hBTC tradeable.
 *
 * # Why this is a factory and not a module-level singleton
 *
 * `deepbook()` takes the trading address and the set of BalanceManagers at
 * construction time — they are baked into every transaction the client builds.
 * Both change when the user connects, disconnects, or creates their manager,
 * so a module-level instance would build orders against whoever connected
 * first. The instances are cached by their inputs instead.
 *
 * # Registering our own coins
 *
 * The SDK ships a `CoinMap` for testnet that knows about DEEP, SUI, DBUSDC and
 * friends. It does not know about hBTC — there is no hBTC market on DeepBook,
 * which is precisely why creating one is worth doing — and it certainly does
 * not know about our four option tokens, which did not exist until we
 * published them. Both go in here.
 *
 * The `scalar` field is the one to get right: it is the coin's decimal scalar,
 * and the SDK uses it to convert the human-readable numbers we pass into
 * on-chain units. Get it wrong by a factor of ten and the order still places,
 * just at the wrong price.
 */

import { SuiGrpcClient } from '@mysten/sui/grpc';
import {
  deepbook,
  testnetCoins,
  testnetPools,
  type BalanceManager,
  type CoinMap,
  type PoolMap,
} from '@mysten/deepbook-v3';
import { HASHI_TESTNET, HBTC, SUI_FULLNODE_URL, SUI_NETWORK } from '@/lib/config';
import {
  SATOSHIFLOW,
  isDeployed,
  optionCoinType,
  type SeriesDefinition,
} from '@/lib/options/config';

/** Coin keys, as strings, because that is the currency the SDK's API deals in. */
export const HBTC_KEY = 'HBTC';
export const QUOTE_KEY = 'DBUSDC';
export const DEEP_KEY = 'DEEP';

/** The hBTC spot market. Stretch goal; empty until the pool exists. */
export const HBTC_POOL_KEY = 'HBTC_DBUSDC';
const HBTC_POOL_ID = process.env.NEXT_PUBLIC_POOL_HBTC_DBUSDC ?? '';

/** The BalanceManager key used throughout the app. One manager per user. */
export const MANAGER_KEY = 'satoshiflow';

/**
 * The SDK's coin map, including every option token the registry lists.
 *
 * Series arrive as an argument rather than from module scope now that they are
 * discovered at runtime: a coin map built at import time could only ever
 * describe series that existed when the bundle was made.
 */
export function buildCoinMap(series: readonly SeriesDefinition[] = []): CoinMap {
  const coins: CoinMap = {
    ...testnetCoins,
    [HBTC_KEY]: {
      address: HASHI_TESTNET.packageId,
      type: HBTC.type,
      scalar: 10 ** HBTC.decimals,
    },
  };

  if (isDeployed()) {
    for (const definition of series) {
      // Option tokens carry hBTC's 8 decimals, because one unit is backed by
      // exactly one satoshi. Any other scale would put a conversion factor in
      // the middle of the settlement arithmetic.
      coins[definition.poolKey.replace('_DBUSDC', '')] = {
        address: SATOSHIFLOW.packageId,
        type: optionCoinType(definition),
        scalar: 10 ** HBTC.decimals,
      };
    }
  }

  return coins;
}

export function buildPoolMap(series: readonly SeriesDefinition[] = []): PoolMap {
  const pools: PoolMap = { ...testnetPools };

  if (HBTC_POOL_ID) {
    pools[HBTC_POOL_KEY] = {
      address: HBTC_POOL_ID,
      baseCoin: HBTC_KEY,
      quoteCoin: QUOTE_KEY,
    };
  }

  for (const definition of series) {
    if (!definition.poolId) continue;
    pools[definition.poolKey] = {
      address: definition.poolId,
      baseCoin: definition.poolKey.replace('_DBUSDC', ''),
      quoteCoin: QUOTE_KEY,
    };
  }

  return pools;
}

export type DeepBookAwareClient = ReturnType<typeof createDeepbookClient>;

function createDeepbookClient(
  address: string,
  managerId: string | null,
  series: readonly SeriesDefinition[],
) {
  const balanceManagers: Record<string, BalanceManager> = managerId
    ? { [MANAGER_KEY]: { address: managerId } }
    : {};

  return new SuiGrpcClient({
    network: SUI_NETWORK,
    baseUrl: SUI_FULLNODE_URL,
  }).$extend(
    deepbook({
      address,
      coins: buildCoinMap(series),
      pools: buildPoolMap(series),
      balanceManagers,
    }),
  );
}

const cache = new Map<string, DeepBookAwareClient>();

/**
 * A DeepBook client for this address and manager, reused across renders.
 *
 * The cache key includes the manager id because a client built before the user
 * had a BalanceManager cannot place orders — `placeLimitOrder` looks the
 * manager up by key and throws if it is not registered — and that failure
 * would otherwise appear one render after the manager was created and never
 * clear.
 */
export function getDeepbookClient(
  address: string,
  managerId: string | null,
  series: readonly SeriesDefinition[] = [],
): DeepBookAwareClient {
  // The series are part of the key because the coin and pool maps are baked
  // into the client at construction. A client built before a series existed
  // cannot price or trade it, and without this the stale one would be reused
  // for the rest of the session.
  const shape = series.map((definition) => `${definition.key}:${definition.poolId}`).join(',');
  const key = `${address}:${managerId ?? 'none'}:${shape}`;
  let client = cache.get(key);
  if (!client) {
    client = createDeepbookClient(address, managerId, series);
    cache.set(key, client);
  }
  return client;
}

/** The pool key for a series' premium market, or null if it has no pool yet. */
export function poolKeyFor(seriesPoolKey: string): string | null {
  const pools = buildPoolMap();
  return pools[seriesPoolKey] ? seriesPoolKey : null;
}
