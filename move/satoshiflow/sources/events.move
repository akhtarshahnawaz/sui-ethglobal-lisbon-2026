/// Every state transition in SatoshiFlow emits a typed event from here.
///
/// They live in one module rather than next to the code that emits them so
/// that the off-chain indexer has a single list to subscribe to, and so that
/// changing an event shape is a visible, reviewable diff in one file rather
/// than a line buried in a settlement function.
module satoshiflow::events;

use std::string::String;
use sui::event;

// ── Series lifecycle ──────────────────────────────────────────────────────

public struct SeriesInitialised has copy, drop {
    series: ID,
    symbol: String,
    /// USD, 2-dp fixed point. $70,000.00 is 7_000_000.
    strike_usd: u64,
    expiry_ms: u64,
}

public struct SeriesSettled has copy, drop {
    series: ID,
    strike_usd: u64,
    /// The single price the whole series settles at. Captured once, here.
    settlement_usd: u64,
    /// When the oracle observed that price, not when settlement was called.
    observed_at_ms: u64,
    /// Verbatim provenance string from the feed, so the settlement is
    /// auditable from this one event forever.
    source: String,
    settled_by: address,
}

// ── Writer side ───────────────────────────────────────────────────────────

public struct CallWritten has copy, drop {
    series: ID,
    writer: address,
    position: ID,
    /// Collateral locked, in base units of the collateral coin (sats for hBTC).
    collateral: u64,
    /// Option tokens minted. Always equal to `collateral` — the vault is
    /// fully collateralised 1:1 and this event is where you can check that.
    units: u64,
    at_ms: u64,
}

public struct CollateralReclaimed has copy, drop {
    series: ID,
    writer: address,
    position: ID,
    collateral: u64,
    /// What settlement cost the writer. Rounded up, in the pool's favour.
    deduction: u64,
    returned: u64,
}

// ── Holder side ───────────────────────────────────────────────────────────

public struct OptionExercised has copy, drop {
    series: ID,
    holder: address,
    units: u64,
    /// Rounded down, in the pool's favour. Zero for an out-of-the-money series.
    payout: u64,
}

// ── Oracle ────────────────────────────────────────────────────────────────

public struct PriceReported has copy, drop {
    feed: ID,
    price_usd: u64,
    observed_at_ms: u64,
}

// ── Emitters ──────────────────────────────────────────────────────────────

public(package) fun series_initialised(
    series: ID,
    symbol: String,
    strike_usd: u64,
    expiry_ms: u64,
) {
    event::emit(SeriesInitialised { series, symbol, strike_usd, expiry_ms });
}

public(package) fun series_settled(
    series: ID,
    strike_usd: u64,
    settlement_usd: u64,
    observed_at_ms: u64,
    source: String,
    settled_by: address,
) {
    event::emit(SeriesSettled {
        series,
        strike_usd,
        settlement_usd,
        observed_at_ms,
        source,
        settled_by,
    });
}

public(package) fun call_written(
    series: ID,
    writer: address,
    position: ID,
    collateral: u64,
    units: u64,
    at_ms: u64,
) {
    event::emit(CallWritten { series, writer, position, collateral, units, at_ms });
}

public(package) fun collateral_reclaimed(
    series: ID,
    writer: address,
    position: ID,
    collateral: u64,
    deduction: u64,
    returned: u64,
) {
    event::emit(CollateralReclaimed { series, writer, position, collateral, deduction, returned });
}

public(package) fun option_exercised(series: ID, holder: address, units: u64, payout: u64) {
    event::emit(OptionExercised { series, holder, units, payout });
}

public(package) fun price_reported(feed: ID, price_usd: u64, observed_at_ms: u64) {
    event::emit(PriceReported { feed, price_usd, observed_at_ms });
}
