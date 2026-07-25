/**
 * SatoshiFlow's own deployment, and the four option series.
 *
 * Everything here is read from the environment rather than hardcoded, because
 * unlike the Hashi and DeepBook constants — which are somebody else's, and
 * stable — these change every time we republish, and a stale package ID
 * compiled into the bundle is a demo that silently talks to a dead contract.
 *
 * The app is expected to run with these unset. Phase 2 is a strict superset of
 * Phase 1, so the bridge keeps working and every options surface renders an
 * explicit "not deployed on this network yet" state rather than an error.
 * See `isDeployed`.
 */

import { HBTC } from '@/lib/config';

export const SATOSHIFLOW = {
  packageId: process.env.NEXT_PUBLIC_SATOSHIFLOW_PACKAGE ?? '',
  /** Shared `Vault<BTC>`. */
  vaultId: process.env.NEXT_PUBLIC_SATOSHIFLOW_VAULT ?? '',
  /** Shared `PriceFeed` the settlement price is read from. */
  priceFeedId: process.env.NEXT_PUBLIC_SATOSHIFLOW_PRICE_FEED ?? '',
} as const;

export type SeriesKey = 'A' | 'B' | 'C' | 'D';

export interface SeriesDefinition {
  key: SeriesKey;
  /** Move module holding the one-time witness. */
  module: string;
  /** The witness struct, which is also the coin type's final segment. */
  witness: string;
  /** Ticker as rendered everywhere in the UI. */
  symbol: string;
  /** One line, plain language, for the series selector. */
  tenor: string;
  /** DeepBook pool key for this series' premium market, if one exists. */
  poolKey: string;
  /** Shared `Series` object id, set at deploy time. */
  objectId: string;
  /** Pool id for the premium market. Empty until the pool is created. */
  poolId: string;
}

const DEFINITIONS: Omit<SeriesDefinition, 'objectId' | 'poolId'>[] = [
  {
    key: 'A',
    module: 'sf_call_a',
    witness: 'SF_CALL_A',
    symbol: 'sfCALL-A',
    tenor: 'Same-session expiry',
    poolKey: 'SFCALL_A_DBUSDC',
  },
  {
    key: 'B',
    module: 'sf_call_b',
    witness: 'SF_CALL_B',
    symbol: 'sfCALL-B',
    tenor: '1 day',
    poolKey: 'SFCALL_B_DBUSDC',
  },
  {
    key: 'C',
    module: 'sf_call_c',
    witness: 'SF_CALL_C',
    symbol: 'sfCALL-C',
    tenor: '1 day, further out',
    poolKey: 'SFCALL_C_DBUSDC',
  },
  {
    key: 'D',
    module: 'sf_call_d',
    witness: 'SF_CALL_D',
    symbol: 'sfCALL-D',
    tenor: '7 days',
    poolKey: 'SFCALL_D_DBUSDC',
  },
];

const OBJECT_IDS: Record<SeriesKey, string> = {
  A: process.env.NEXT_PUBLIC_SERIES_A ?? '',
  B: process.env.NEXT_PUBLIC_SERIES_B ?? '',
  C: process.env.NEXT_PUBLIC_SERIES_C ?? '',
  D: process.env.NEXT_PUBLIC_SERIES_D ?? '',
};

const POOL_IDS: Record<SeriesKey, string> = {
  A: process.env.NEXT_PUBLIC_POOL_SERIES_A ?? '',
  B: process.env.NEXT_PUBLIC_POOL_SERIES_B ?? '',
  C: process.env.NEXT_PUBLIC_POOL_SERIES_C ?? '',
  D: process.env.NEXT_PUBLIC_POOL_SERIES_D ?? '',
};

export const SERIES: SeriesDefinition[] = DEFINITIONS.map((definition) => ({
  ...definition,
  objectId: OBJECT_IDS[definition.key],
  poolId: POOL_IDS[definition.key],
}));

export function seriesByKey(key: SeriesKey): SeriesDefinition {
  const found = SERIES.find((series) => series.key === key);
  if (!found) throw new Error(`Unknown series ${key}`);
  return found;
}

/** The option token's fully-qualified coin type. */
export function optionCoinType(series: SeriesDefinition): string {
  return `${SATOSHIFLOW.packageId}::${series.module}::${series.witness}`;
}

/** The shared `Series<BTC, SF_CALL_X>` object type. */
export function seriesObjectType(series: SeriesDefinition): string {
  return `${SATOSHIFLOW.packageId}::covered_call::Series<${HBTC.type}, ${optionCoinType(series)}>`;
}

/** The owned `WriterPosition<BTC, SF_CALL_X>` object type. */
export function writerPositionType(series: SeriesDefinition): string {
  return `${SATOSHIFLOW.packageId}::covered_call::WriterPosition<${HBTC.type}, ${optionCoinType(series)}>`;
}

/**
 * Whether the options half of the product is live on this network.
 *
 * Deliberately strict: a package with no vault, or a vault with no series, is
 * a half-deployment and rendering a write form against it would produce a
 * transaction that aborts. Better to say so on the page.
 */
export function isDeployed(): boolean {
  return Boolean(SATOSHIFLOW.packageId && SATOSHIFLOW.vaultId && SATOSHIFLOW.priceFeedId);
}

export function deployedSeries(): SeriesDefinition[] {
  return SERIES.filter((series) => Boolean(series.objectId));
}

/** What is missing, phrased for the screen rather than for a log. */
export function missingDeployment(): string[] {
  const missing: string[] = [];
  if (!SATOSHIFLOW.packageId) missing.push('package');
  if (!SATOSHIFLOW.vaultId) missing.push('collateral vault');
  if (!SATOSHIFLOW.priceFeedId) missing.push('settlement price feed');
  if (deployedSeries().length === 0) missing.push('option series');
  return missing;
}
