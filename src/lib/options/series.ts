/**
 * The derived state of an option series: everything the UI needs to say about
 * a series that is not literally a field on the on-chain object.
 *
 * Kept out of components on purpose. "Is this series still writable" is a
 * question with four possible answers and a clock in it, and the answer has to
 * be identical in the series selector, the write button's disabled reason, and
 * the position dashboard's action column. One function, three call sites.
 */

import { fixedToUsd } from '@/lib/format';
import { blackScholes, timeToExpiryYears, DEFAULT_IV } from '@/lib/pricing/black-scholes';
import type { SeriesDefinition } from './config';

/** The shape we parse an on-chain `Series` object into. */
export interface OnChainSeries {
  objectId: string;
  symbol: string;
  /** USD, 2-dp fixed point, exactly as stored on chain. */
  strikeUsd: bigint;
  expiryMs: number;
  settled: boolean;
  settlementUsd: bigint;
  settlementObservedAtMs: number;
  settlementSource: string;
  /** Satoshis of collateral ever locked against this series. */
  totalWritten: bigint;
  totalExercised: bigint;
  totalReclaimed: bigint;
  /** Option tokens outstanding, i.e. written and not yet exercised. */
  outstandingSupply: bigint;
}

export type SeriesPhase =
  /** Before expiry: writable, tradeable. */
  | 'live'
  /** Past expiry, no settlement price recorded yet. Nothing can be claimed. */
  | 'awaiting-settlement'
  /** Settled in the money: holders have a payout, writers have a deduction. */
  | 'settled-itm'
  /** Settled at or below the strike: the option expired worthless. */
  | 'settled-otm';

export interface SeriesState {
  phase: SeriesPhase;
  msToExpiry: number;
  /** Spot / strike. Above 1.0 the option is in the money. */
  moneyness: number | null;
  /** Fair-value premium per 1 hBTC, in dollars. Null without a spot price. */
  fairPremium: number | null;
  delta: number | null;
}

export function seriesPhase(series: OnChainSeries, nowMs: number): SeriesPhase {
  if (!series.settled) {
    return nowMs < series.expiryMs ? 'live' : 'awaiting-settlement';
  }
  return series.settlementUsd > series.strikeUsd ? 'settled-itm' : 'settled-otm';
}

/** Everything derived, in one pass, so a component never recomputes half of it. */
export function seriesState(
  series: OnChainSeries,
  {
    nowMs,
    spotUsd,
    volatility = DEFAULT_IV,
  }: { nowMs: number; spotUsd: bigint | null; volatility?: number },
): SeriesState {
  const phase = seriesPhase(series, nowMs);
  const msToExpiry = Math.max(series.expiryMs - nowMs, 0);

  if (spotUsd === null || spotUsd <= 0n) {
    return { phase, msToExpiry, moneyness: null, fairPremium: null, delta: null };
  }

  const spot = fixedToUsd(spotUsd);
  const strike = fixedToUsd(series.strikeUsd);
  const quote = blackScholes({
    spot,
    strike,
    timeYears: timeToExpiryYears(series.expiryMs, nowMs),
    volatility,
  });

  return {
    phase,
    msToExpiry,
    moneyness: spot / strike,
    fairPremium: quote.call,
    delta: quote.delta,
  };
}

/** Can a writer still open a position against this series? */
export function canWrite(series: OnChainSeries, nowMs: number): boolean {
  return seriesPhase(series, nowMs) === 'live';
}

/**
 * Why the write button is off. Never returns a bare "disabled" — a dead
 * control with no explanation is the failure mode the design system calls out
 * by name.
 */
export function writeBlockedReason(
  series: OnChainSeries,
  nowMs: number,
  balanceSats: bigint,
  amountSats: bigint,
): string | null {
  const phase = seriesPhase(series, nowMs);
  if (phase === 'awaiting-settlement') return 'This series has expired and is awaiting settlement.';
  if (phase !== 'live') return 'This series has settled. Pick one that has not expired.';
  if (amountSats <= 0n) return 'Enter the amount of hBTC to lock as collateral.';
  if (amountSats > balanceSats) return 'You do not hold that much hBTC.';
  return null;
}

/**
 * Payout per unit at settlement, in satoshis — the same arithmetic as
 * `covered_call::payout_for`, floor and all.
 *
 * Duplicated in TypeScript rather than read back from chain because the UI has
 * to show the figure *before* the transaction exists. The Move tests pin the
 * on-chain side and `series.test.ts` pins this side against the same hand
 * calculations, so a divergence fails a test rather than shorting a user.
 */
export function payoutForSats(units: bigint, strikeUsd: bigint, settlementUsd: bigint): bigint {
  if (settlementUsd <= strikeUsd) return 0n;
  return (units * (settlementUsd - strikeUsd)) / settlementUsd;
}

/**
 * What settlement costs a writer, in satoshis. Rounds **up**, matching
 * `covered_call::deduction_for`.
 *
 * The asymmetry is deliberate and is explained at length in the Move module:
 * flooring both sides lets a fragmented writer base and a consolidated holder
 * drain the vault by the rounding gap.
 */
export function deductionForSats(collateral: bigint, strikeUsd: bigint, settlementUsd: bigint): bigint {
  if (settlementUsd <= strikeUsd) return 0n;
  const numerator = collateral * (settlementUsd - strikeUsd);
  return (numerator + settlementUsd - 1n) / settlementUsd;
}

/** What a writer gets back once the series has settled. */
export function reclaimableSats(collateral: bigint, series: OnChainSeries): bigint {
  if (!series.settled) return 0n;
  return collateral - deductionForSats(collateral, series.strikeUsd, series.settlementUsd);
}

/**
 * Intrinsic value of one unit at a given spot, in satoshis. Used for the
 * holder-side position rows before settlement, where it is an estimate and is
 * labelled as one.
 */
export function intrinsicSats(units: bigint, strikeUsd: bigint, spotUsd: bigint): bigint {
  return payoutForSats(units, strikeUsd, spotUsd);
}

/**
 * Sorting for the series strip: live first, then soonest expiry.
 *
 * Creation order is meaningless here — markers are handed out lowest-free-first
 * and get re-armed, so marker 02 can expire long after marker 09. Expiry is the
 * only ordering a reader can reason about.
 */
export function compareSeries(a: OnChainSeries, b: OnChainSeries, nowMs: number): number {
  const rank = (series: OnChainSeries) => (seriesPhase(series, nowMs) === 'live' ? 0 : 1);
  const byPhase = rank(a) - rank(b);
  return byPhase !== 0 ? byPhase : a.expiryMs - b.expiryMs;
}

export function seriesLabel(definition: SeriesDefinition, series: OnChainSeries): string {
  return `${definition.symbol} · ${series.symbol}`;
}
