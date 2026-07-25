/// The settlement price feed.
///
/// # Why this module exists
///
/// Settlement is permissionless: once a series has expired, anyone may call
/// `covered_call::settle_series`. That is only safe if the *price* is not
/// something the caller supplies. So the price lives here, in a shared object,
/// written by a separate authority and read by settlement.
///
/// # Honest disclosure
///
/// On Sui testnet the observations are pushed by our own reporter
/// (`scripts/report-price.ts`), which reads Pyth's BTC/USD feed
/// (`0xf9c0172b…`, the one the DeepBook SDK already wires for DBTC) and
/// cross-checks it against the DeepBook `HBTC/DBUSDC` mid before publishing.
/// The `OracleCap` that authorises a push is therefore a trusted role, and we
/// would rather say so plainly than dress a single reporter up as an oracle
/// network.
///
/// The interface is shaped the way it is — an observation carrying a price, the
/// time it was observed, and a named source — so that replacing the reporter
/// with a direct read of a Pyth `PriceInfoObject` is a change to one function
/// in this module and touches no settlement logic at all.
///
/// # Freshness
///
/// A settlement observation must have been taken **at or after** the series
/// expiry, and no later than `max_settlement_lag_ms` after it. Both bounds
/// matter: the first stops a series settling at a pre-expiry price, the second
/// stops it settling at a price from hours later that happens to suit whoever
/// called.
module satoshiflow::oracle;

use std::string::{Self, String};
use sui::clock::Clock;
use satoshiflow::events;

// ── Errors ────────────────────────────────────────────────────────────────

/// Reported price is zero.
const EZeroPrice: u64 = 0;
/// Reported observation is older than the one already recorded.
const EStaleReport: u64 = 1;
/// The feed's latest observation predates the expiry being settled.
const EObservationBeforeExpiry: u64 = 2;
/// The feed's latest observation is too long after the expiry to be a fair
/// settlement price.
const EObservationTooLate: u64 = 3;
/// The feed has never been written to.
const EFeedEmpty: u64 = 4;

// ── Types ─────────────────────────────────────────────────────────────────

/// Authority to publish an observation. Held by the reporter.
public struct OracleCap has key, store {
    id: UID,
}

public struct PriceFeed has key {
    id: UID,
    /// BTC/USD as a 2-dp fixed-point integer. $67,412.00 is `6_741_200`.
    price_usd: u64,
    observed_at_ms: u64,
    /// Provenance, recorded verbatim and copied into the settlement event.
    source: String,
    max_settlement_lag_ms: u64,
    updates: u64,
}

// ── Publish ───────────────────────────────────────────────────────────────

fun init(ctx: &mut TxContext) {
    transfer::transfer(OracleCap { id: object::new(ctx) }, ctx.sender());
}

public fun create_feed(
    _: &OracleCap,
    source: vector<u8>,
    max_settlement_lag_ms: u64,
    ctx: &mut TxContext,
) {
    transfer::share_object(PriceFeed {
        id: object::new(ctx),
        price_usd: 0,
        observed_at_ms: 0,
        source: string::utf8(source),
        max_settlement_lag_ms,
        updates: 0,
    });
}

/// Publish an observation. The timestamp is the chain's, not the reporter's,
/// so a reporter cannot backdate or postdate an observation to make a series
/// settle somewhere it should not.
public fun report(_: &OracleCap, feed: &mut PriceFeed, price_usd: u64, clock: &Clock) {
    assert!(price_usd > 0, EZeroPrice);
    let now = clock.timestamp_ms();
    assert!(now >= feed.observed_at_ms, EStaleReport);

    feed.price_usd = price_usd;
    feed.observed_at_ms = now;
    feed.updates = feed.updates + 1;

    events::price_reported(object::id(feed), price_usd, now);
}

// ── Read ──────────────────────────────────────────────────────────────────

/// The price a series expiring at `expiry_ms` settles at, with its provenance.
/// Aborts rather than returning a price that fails the freshness bounds.
public(package) fun settlement_price(feed: &PriceFeed, expiry_ms: u64): (u64, u64, String) {
    assert!(feed.updates > 0, EFeedEmpty);
    assert!(feed.observed_at_ms >= expiry_ms, EObservationBeforeExpiry);
    assert!(feed.observed_at_ms - expiry_ms <= feed.max_settlement_lag_ms, EObservationTooLate);
    (feed.price_usd, feed.observed_at_ms, feed.source)
}

public fun price_usd(feed: &PriceFeed): u64 {
    feed.price_usd
}

public fun observed_at_ms(feed: &PriceFeed): u64 {
    feed.observed_at_ms
}

public fun source(feed: &PriceFeed): String {
    feed.source
}

public fun max_settlement_lag_ms(feed: &PriceFeed): u64 {
    feed.max_settlement_lag_ms
}

public fun updates(feed: &PriceFeed): u64 {
    feed.updates
}

// ── Test support ──────────────────────────────────────────────────────────

#[test_only]
public fun init_for_testing(ctx: &mut TxContext) {
    init(ctx);
}

#[test_only]
public fun mint_oracle_cap_for_testing(ctx: &mut TxContext): OracleCap {
    OracleCap { id: object::new(ctx) }
}
