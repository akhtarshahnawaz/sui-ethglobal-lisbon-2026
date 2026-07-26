/**
 * SatoshiFlow's own deployment, and the series it knows about.
 *
 * Ids are read from the environment rather than hardcoded, because unlike the
 * Hashi and DeepBook constants — which are somebody else's, and stable — these
 * change every time we republish, and a stale package id compiled into the
 * bundle is a demo that silently talks to a dead contract.
 *
 * # Series are not in here any more
 *
 * They used to be: four definitions, four ids in four environment variables,
 * and a `'A' | 'B' | 'C' | 'D'` union threaded through every component. That
 * made "which series exist" a build-time fact, so creating one meant editing
 * config and rebuilding — and it could never describe a series created after
 * the bundle was made.
 *
 * The set now comes from the on-chain `Registry`, so a `SeriesKey` is whatever
 * the chain says it is. See `readRegistry` in `lib/sui/satoshiflow.ts`.
 *
 * The app is expected to run with all of this unset. Phase 2 is a strict
 * superset of Phase 1, so the bridge keeps working and every options surface
 * renders an explicit "not deployed on this network yet" state rather than an
 * error. See `isDeployed`.
 */

import { HBTC } from '@/lib/config';

export const SATOSHIFLOW = {
  packageId: process.env.NEXT_PUBLIC_SATOSHIFLOW_PACKAGE ?? '',
  /** Shared `Vault<BTC>`. */
  vaultId: process.env.NEXT_PUBLIC_SATOSHIFLOW_VAULT ?? '',
  /** Shared `PriceFeed` the settlement price is read from. */
  priceFeedId: process.env.NEXT_PUBLIC_SATOSHIFLOW_PRICE_FEED ?? '',
  /** Shared `Registry` listing every series. */
  registryId: process.env.NEXT_PUBLIC_SATOSHIFLOW_REGISTRY ?? '',
} as const;

/**
 * Who may create series from the UI.
 *
 * Cosmetic, and deliberately so. The `AdminCap` is what actually authorises
 * `create_series` on chain, and it is held by one address; this only decides
 * whether to render a form that would otherwise abort for everyone else.
 * Treating it as the security boundary would be a mistake — it is a courtesy.
 */
export const ADMIN_ADDRESS = process.env.NEXT_PUBLIC_ADMIN_ADDRESS ?? '';

/** The marker suffix, e.g. `07`. Unique per live series, and reused after retirement. */
export type SeriesKey = string;

export interface SeriesDefinition {
  key: SeriesKey;
  /** The on-chain coin symbol, e.g. `sfCALL-07`. Identity, not a description. */
  symbol: string;
  /** What the series *is*: strike and expiry, for headings and selectors. */
  label: string;
  /** One line, plain language, for the series strip. */
  tenor: string;
  /** Fully-qualified option coin type, exactly as the registry recorded it. */
  coinType: string;
  /** Shared `Series` object id. */
  objectId: string;
  /** DeepBook pool for the premium market. Empty until one is created. */
  poolId: string;
  /** DeepBook pool key, derived from the marker. */
  poolKey: string;
}

/** The shared `Series<BTC, T>` object type. */
export function seriesObjectType(series: SeriesDefinition): string {
  return `${SATOSHIFLOW.packageId}::covered_call::Series<${HBTC.type}, ${series.coinType}>`;
}

/** The owned `WriterPosition<BTC, T>` object type. */
export function writerPositionType(series: SeriesDefinition): string {
  return `${SATOSHIFLOW.packageId}::covered_call::WriterPosition<${HBTC.type}, ${series.coinType}>`;
}

/** The option token's fully-qualified coin type. */
export function optionCoinType(series: SeriesDefinition): string {
  return series.coinType;
}

/**
 * Whether the options half of the product is live on this network.
 *
 * The registry is part of the test now: without it the app cannot discover a
 * single series, so a deployment missing one is a half-deployment and a write
 * form rendered against it would build a transaction that aborts.
 */
export function isDeployed(): boolean {
  return Boolean(
    SATOSHIFLOW.packageId &&
      SATOSHIFLOW.vaultId &&
      SATOSHIFLOW.priceFeedId &&
      SATOSHIFLOW.registryId,
  );
}

/** What is missing, phrased for the screen rather than for a log. */
export function missingDeployment(): string[] {
  const missing: string[] = [];
  if (!SATOSHIFLOW.packageId) missing.push('package');
  if (!SATOSHIFLOW.vaultId) missing.push('collateral vault');
  if (!SATOSHIFLOW.priceFeedId) missing.push('settlement price feed');
  if (!SATOSHIFLOW.registryId) missing.push('series registry');
  return missing;
}

/**
 * Build a definition from one registry entry.
 *
 * `tenor` is derived rather than declared, because a series created at runtime
 * has no hand-written description and "1 day, further out" was only ever true
 * of a fixed set someone wrote by hand.
 */
export function definitionFromEntry({
  coinType,
  objectId,
  poolId,
  strikeUsd,
  expiryMs,
  symbol,
}: {
  coinType: string;
  objectId: string;
  poolId: string;
  /** USD, 2-dp fixed point. */
  strikeUsd: bigint;
  expiryMs: number;
  symbol: string;
}): SeriesDefinition {
  const key = coinType.split('::').pop()?.replace(/^SF_/, '') ?? coinType;
  return {
    key,
    symbol: symbol || `sfCALL-${key}`,
    label: describeSeries(strikeUsd, expiryMs),
    tenor: describeTenor(expiryMs),
    coinType,
    objectId,
    poolId,
    poolKey: `SFCALL_${key}_DBUSDC`,
  };
}

/**
 * The instrument ticker, in the convention every options venue uses:
 * underlying, expiry, strike, right.
 *
 * `sfCALL-07` is an identifier — it names a coin type and says nothing about
 * the contract, and two markers apart can be a week and ten thousand dollars
 * apart. `BTC-2AUG-69000-C` is the same string a Deribit or CME screen would
 * show, so it needs no explaining to anyone who has traded an option and
 * sorts and scans correctly for everyone else.
 */
function describeSeries(strikeUsd: bigint, expiryMs: number): string {
  const strike = Math.round(Number(strikeUsd) / 100);
  const date = new Date(expiryMs);
  const day = date.getUTCDate();
  const month = MONTHS[date.getUTCMonth()];
  return `BTC-${day}${month}-${strike}-C`;
}

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

/** A tenor a reader can scan, from an absolute expiry. */
function describeTenor(expiryMs: number): string {
  const ms = expiryMs - Date.now();
  if (ms <= 0) return 'Expired';
  const minutes = Math.round(ms / 60_000);
  if (minutes < 90) return `${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} hours`;
  return `${Math.round(hours / 24)} days`;
}
