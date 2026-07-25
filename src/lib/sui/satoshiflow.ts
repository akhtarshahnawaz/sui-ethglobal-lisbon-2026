/**
 * Transaction builders and object readers for the `satoshiflow` Move package.
 *
 * Same architecture as the Hashi side: this module builds unsigned
 * `Transaction`s and reads over gRPC; dapp-kit signs. Nothing here executes.
 *
 * Every entry point is a `public fun` rather than an `entry fun`, which means
 * the returned objects — the option tokens, the writer position, the payout
 * coin — come back as transaction results that the PTB has to do something
 * with. Transferring them to the sender is that something, and doing it here
 * rather than in the contract is what keeps `write_call` composable: a future
 * PTB could mint and list in one transaction without ever letting the tokens
 * touch the writer's address.
 */

import { Transaction } from '@mysten/sui/transactions';
import { HBTC } from '@/lib/config';
import { SATOSHIFLOW, optionCoinType, writerPositionType, type SeriesDefinition } from '@/lib/options/config';
import type { OnChainSeries } from '@/lib/options/series';
import { suiClient } from './client';

/** The shared `Clock`. Fixed address, same on every network. */
const CLOCK = '0x6';

function typeArgs(series: SeriesDefinition): [string, string] {
  return [HBTC.type, optionCoinType(series)];
}

function target(fn: string): `${string}::${string}::${string}` {
  return `${SATOSHIFLOW.packageId}::covered_call::${fn}` as `${string}::${string}::${string}`;
}

// ── Transactions ──────────────────────────────────────────────────────────

/**
 * Lock collateral and mint the matching option tokens.
 *
 * The collateral coin is sourced with `tx.coin`, which draws from the address
 * balance and falls back to owned coin objects. That order matters for hBTC
 * specifically: it is registered through Sui's `coin_registry`, so holders
 * typically have an address balance and **zero** coin objects, and a builder
 * that only knew how to merge `Coin<BTC>` objects would find nothing to spend.
 */
export function buildWriteCall({
  series,
  seriesObjectId,
  amountSats,
  sender,
}: {
  series: SeriesDefinition;
  seriesObjectId: string;
  amountSats: bigint;
  sender: string;
}): Transaction {
  const tx = new Transaction();
  const collateral = tx.coin({ type: HBTC.type, balance: amountSats });

  // `moveCall` results are typed as an open-ended tuple, so under
  // `noUncheckedIndexedAccess` each element reads as possibly-undefined. The
  // arity is fixed by the Move signature — `write_call` returns exactly two —
  // so the assertions restate what the contract already guarantees.
  const results = tx.moveCall({
    target: target('write_call'),
    typeArguments: typeArgs(series),
    arguments: [
      tx.object(SATOSHIFLOW.vaultId),
      tx.object(seriesObjectId),
      collateral,
      tx.object(CLOCK),
    ],
  });

  tx.transferObjects([results[0]!, results[1]!], sender);
  return tx;
}

/**
 * Burn option tokens and take the payout.
 *
 * Works for a worthless series too — the tokens are burned and the coin comes
 * back empty. The UI is expected to say so plainly rather than hide the
 * button, because leaving worthless supply outstanding is how a series never
 * finishes winding down.
 */
export function buildExercise({
  series,
  seriesObjectId,
  unitsSats,
  sender,
}: {
  series: SeriesDefinition;
  seriesObjectId: string;
  unitsSats: bigint;
  sender: string;
}): Transaction {
  const tx = new Transaction();
  const tokens = tx.coin({ type: optionCoinType(series), balance: unitsSats });

  const [payout] = tx.moveCall({
    target: target('exercise'),
    typeArguments: typeArgs(series),
    arguments: [tx.object(SATOSHIFLOW.vaultId), tx.object(seriesObjectId), tokens],
  });

  tx.transferObjects([payout!], sender);
  return tx;
}

/** Close a writer position and take back what settlement left. */
export function buildReclaim({
  series,
  seriesObjectId,
  positionId,
  sender,
}: {
  series: SeriesDefinition;
  seriesObjectId: string;
  positionId: string;
  sender: string;
}): Transaction {
  const tx = new Transaction();

  const [collateral] = tx.moveCall({
    target: target('reclaim_collateral'),
    typeArguments: typeArgs(series),
    arguments: [
      tx.object(SATOSHIFLOW.vaultId),
      tx.object(seriesObjectId),
      tx.object(positionId),
    ],
  });

  tx.transferObjects([collateral!], sender);
  return tx;
}

/**
 * Record the settlement price.
 *
 * Takes no capability and returns nothing — anyone may call it once the series
 * has expired. The price comes from the shared feed, not from the caller, so
 * there is nothing here to trust whoever pays the gas with. Worth surfacing in
 * the UI: settlement being permissionless is the difference between a protocol
 * and a service.
 */
export function buildSettleSeries({
  series,
  seriesObjectId,
}: {
  series: SeriesDefinition;
  seriesObjectId: string;
}): Transaction {
  const tx = new Transaction();
  tx.moveCall({
    target: target('settle_series'),
    typeArguments: typeArgs(series),
    arguments: [
      tx.object(seriesObjectId),
      tx.object(SATOSHIFLOW.priceFeedId),
      tx.object(CLOCK),
    ],
  });
  return tx;
}

// ── Reads ─────────────────────────────────────────────────────────────────

/**
 * gRPC returns Move struct fields as JSON with u64s as strings, so every
 * numeric field goes through here. A missing field yields 0n rather than NaN
 * so a shape change degrades to a wrong-looking zero rather than to `NaN` in
 * a balance, which the formatters would render as garbage.
 */
function u64(value: unknown): bigint {
  if (typeof value === 'string') return BigInt(value);
  if (typeof value === 'number') return BigInt(Math.trunc(value));
  if (typeof value === 'bigint') return value;
  return 0n;
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

export async function readSeries(objectId: string): Promise<OnChainSeries> {
  const { object } = await suiClient.core.getObject({ objectId, include: { json: true } });
  const fields = (object.json ?? {}) as Record<string, unknown>;

  return {
    objectId,
    symbol: str(fields.symbol),
    strikeUsd: u64(fields.strike_usd),
    expiryMs: Number(u64(fields.expiry_ms)),
    settled: Boolean(fields.settled),
    settlementUsd: u64(fields.settlement_usd),
    settlementObservedAtMs: Number(u64(fields.settlement_observed_at_ms)),
    settlementSource: str(fields.settlement_source),
    totalWritten: u64(fields.total_written),
    totalExercised: u64(fields.total_exercised),
    totalReclaimed: u64(fields.total_reclaimed),
    // `treasury` is a nested TreasuryCap; its `total_supply` is the option
    // supply still outstanding.
    outstandingSupply: u64(
      ((fields.treasury as Record<string, unknown> | undefined)?.total_supply as
        | Record<string, unknown>
        | undefined)?.value ?? 0,
    ),
  };
}

export interface WriterPositionRow {
  objectId: string;
  seriesKey: SeriesDefinition['key'];
  seriesObjectId: string;
  collateralSats: bigint;
  writtenAtMs: number;
}

/** Every writer position this address holds, across every series. */
export async function readWriterPositions(
  owner: string,
  series: SeriesDefinition[],
): Promise<WriterPositionRow[]> {
  const perSeries = await Promise.all(
    series.map(async (definition) => {
      const { objects } = await suiClient.core.listOwnedObjects({
        owner,
        type: writerPositionType(definition),
        include: { json: true },
      });

      return objects.map((object): WriterPositionRow => {
        const fields = (object.json ?? {}) as Record<string, unknown>;
        return {
          objectId: object.objectId,
          seriesKey: definition.key,
          seriesObjectId: str(fields.series),
          collateralSats: u64(fields.collateral),
          writtenAtMs: Number(u64(fields.written_at_ms)),
        };
      });
    }),
  );

  return perSeries.flat().sort((a, b) => b.writtenAtMs - a.writtenAtMs);
}

export interface PriceFeedSnapshot {
  priceUsd: bigint;
  observedAtMs: number;
  source: string;
  maxSettlementLagMs: number;
  updates: bigint;
}

export async function readPriceFeed(): Promise<PriceFeedSnapshot> {
  const { object } = await suiClient.core.getObject({
    objectId: SATOSHIFLOW.priceFeedId,
    include: { json: true },
  });
  const fields = (object.json ?? {}) as Record<string, unknown>;

  return {
    priceUsd: u64(fields.price_usd),
    observedAtMs: Number(u64(fields.observed_at_ms)),
    source: str(fields.source),
    maxSettlementLagMs: Number(u64(fields.max_settlement_lag_ms)),
    updates: u64(fields.updates),
  };
}

export interface VaultSnapshot {
  totalBalanceSats: bigint;
  obligationsSats: bigint;
  surplusSats: bigint;
}

/**
 * The vault's own numbers, straight off the object.
 *
 * Worth putting on screen: `surplus` is the rounding dust the pool has kept,
 * and the fact that it only ever grows is the visible half of the solvency
 * argument.
 */
export async function readVault(): Promise<VaultSnapshot> {
  const { object } = await suiClient.core.getObject({
    objectId: SATOSHIFLOW.vaultId,
    include: { json: true },
  });
  const fields = (object.json ?? {}) as Record<string, unknown>;

  const total = u64(
    (fields.funds as Record<string, unknown> | undefined)?.value ?? fields.funds ?? 0,
  );
  const obligations = u64(fields.obligations);

  return {
    totalBalanceSats: total,
    obligationsSats: obligations,
    surplusSats: total > obligations ? total - obligations : 0n,
  };
}
