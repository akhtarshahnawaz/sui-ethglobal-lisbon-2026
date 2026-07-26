/// Fully collateralised, cash-settled, European covered calls on a Sui coin.
///
/// # The product
///
/// A writer locks collateral `C` (hBTC) and receives an equal number of units
/// of a fungible option token `T`, which they sell on DeepBook for the premium.
/// At expiry the series settles at one recorded price. If the settlement price
/// is at or below the strike the option is worthless, holders get nothing and
/// writers reclaim everything. Above the strike, the option's intrinsic value
/// is paid out of collateral to whoever holds the token, and the writer
/// reclaims the rest.
///
/// # Settlement arithmetic
///
/// With `u` units of the option token, strike `K` and settlement price `S`,
/// both USD in 2-dp fixed point:
///
/// ```text
/// S <= K   payout = 0
/// S >  K   payout = floor( u * (S - K) / S )
/// ```
///
/// A writer who locked `c` of collateral has `ceil( c * (S - K) / S )` deducted
/// and reclaims the remainder.
///
/// ## Why the two roundings differ, and why that is the point
///
/// Both directions round **towards the pool**. Holders are paid down, writers
/// are charged up.
///
/// Flooring both would be unsound, and not subtly. Take `(S - K) / S = 0.5`
/// with two writers who locked 1 unit each. Each writer's deduction floors to
/// 0, so both reclaim 1 — the entire 2 units of collateral. A holder who
/// acquired both units in one balance exercises for `floor(2 * 0.5) = 1`.
/// Three units leave a pool that only ever held two. Flooring is subadditive,
/// so fragmenting the writer side while consolidating the holder side drains
/// the vault by exactly that gap.
///
/// Charging writers the ceiling closes it, because
/// `sum(ceil(c_j * r)) >= ceil(sum(c_j) * r) >= floor(C * r) >= sum(floor(u_i * r))`.
/// The cost is at most one base unit per writer position — one satoshi — and it
/// stays in the vault as surplus. `vault::surplus` is the running total, and it
/// only ever goes up.
///
/// # What is deliberately not here
///
/// No margin, no liquidations, no early exercise. Collateral is 1:1 with
/// exposure, so solvency needs no oracle — only settlement does.
module satoshiflow::covered_call;

use std::string::{Self, String};
use sui::clock::Clock;
use sui::coin::{Self, Coin, TreasuryCap};

use satoshiflow::events;
use satoshiflow::oracle::{Self, PriceFeed};
use satoshiflow::registry::{Self, Registry};
use satoshiflow::vault::{Self, Vault, AdminCap};

// ── Errors ────────────────────────────────────────────────────────────────

/// The series has already been settled.
const EAlreadySettled: u64 = 0;
/// The series has not been settled yet.
const ENotSettled: u64 = 1;
/// The series has expired; no new calls can be written against it.
const ESeriesExpired: u64 = 2;
/// The series has not reached its expiry yet.
const ENotExpired: u64 = 3;
/// Zero-value collateral or a zero-value option balance.
const EZeroAmount: u64 = 4;
/// The writer position belongs to a different series.
const EWrongSeries: u64 = 5;
/// Strike must be a positive price.
const EZeroStrike: u64 = 6;
/// Expiry must be in the future at initialisation.
const EExpiryInPast: u64 = 7;
/// The treasury handed over at initialisation has already minted supply.
const ETreasuryNotEmpty: u64 = 8;
/// The series still has option tokens outstanding, so it cannot be re-armed.
const ESupplyOutstanding: u64 = 9;
/// The series still owes collateral to writers, so it cannot be re-armed.
const ECollateralOutstanding: u64 = 10;

// ── Types ─────────────────────────────────────────────────────────────────

/// One option series. Shared, because writers, holders and the settler all
/// need it, and because the settlement price must be visible to everyone at
/// the same value.
///
/// The `TreasuryCap` lives in here and nowhere else. No address holds it, so
/// the only path to minting `T` is `write_call`, which cannot run without
/// locking matching collateral first.
public struct Series<phantom C, phantom T> has key {
    id: UID,
    symbol: String,
    /// USD, 2-dp fixed point.
    strike_usd: u64,
    expiry_ms: u64,
    treasury: TreasuryCap<T>,
    settled: bool,
    /// Meaningless until `settled`.
    settlement_usd: u64,
    settlement_observed_at_ms: u64,
    settlement_source: String,
    total_written: u64,
    total_exercised: u64,
    total_reclaimed: u64,
}

/// A writer's claim on their own collateral. An owned object rather than a
/// row in a table: it shows up in the writer's wallet, can be inspected by any
/// explorer, and can be transferred — the obligation travels with it.
public struct WriterPosition<phantom C, phantom T> has key, store {
    id: UID,
    series: ID,
    collateral: u64,
    written_at_ms: u64,
}

// ── Series lifecycle ──────────────────────────────────────────────────────

/// Create a series. Strike and expiry are parameters rather than module
/// constants so they can be set against the live spot price at deploy time,
/// which is the only moment we actually know it.
public fun init_series<C, T>(
    admin: &AdminCap,
    vault: &mut Vault<C>,
    treasury: TreasuryCap<T>,
    symbol: vector<u8>,
    strike_usd: u64,
    expiry_ms: u64,
    clock: &Clock,
    ctx: &mut TxContext,
) {
    init_series_internal<C, T>(admin, vault, treasury, symbol, strike_usd, expiry_ms, clock, ctx);
}

/// Shared body of `init_series` and `create_series`, returning the id so the
/// registry can record it without a second lookup.
fun init_series_internal<C, T>(
    _admin: &AdminCap,
    vault: &mut Vault<C>,
    treasury: TreasuryCap<T>,
    symbol: vector<u8>,
    strike_usd: u64,
    expiry_ms: u64,
    clock: &Clock,
    ctx: &mut TxContext,
): ID {
    assert!(strike_usd > 0, EZeroStrike);
    assert!(expiry_ms > clock.timestamp_ms(), EExpiryInPast);
    assert!(treasury.total_supply() == 0, ETreasuryNotEmpty);

    vault.register_series<C, T>();

    let series = Series<C, T> {
        id: object::new(ctx),
        symbol: string::utf8(symbol),
        strike_usd,
        expiry_ms,
        treasury,
        settled: false,
        settlement_usd: 0,
        settlement_observed_at_ms: 0,
        settlement_source: string::utf8(b""),
        total_written: 0,
        total_exercised: 0,
        total_reclaimed: 0,
    };

    let series_id = object::id(&series);
    events::series_initialised(series_id, series.symbol, strike_usd, expiry_ms);
    transfer::share_object(series);
    series_id
}

/// Create a series and record it in the registry.
///
/// This is the function that makes a series an operation rather than a
/// deployment. The `TreasuryCap` comes from `markers::mint_cap_NN`, called in
/// the same transaction — Sui's verifier will not let `new_currency<T>` be
/// called with a type from another module, so the mint sits beside the marker
/// declaration and the cap is passed here as a value.
///
/// It goes straight into the shared `Series` and can never be held by an
/// address again, so the guarantee that minting requires locked collateral is
/// exactly the one `init_series` already made.
public fun create_series<C, T>(
    admin: &AdminCap,
    series_registry: &mut Registry,
    vault: &mut Vault<C>,
    treasury: TreasuryCap<T>,
    symbol: vector<u8>,
    strike_usd: u64,
    expiry_ms: u64,
    clock: &Clock,
    ctx: &mut TxContext,
) {
    let series_id = init_series_internal<C, T>(
        admin,
        vault,
        treasury,
        symbol,
        strike_usd,
        expiry_ms,
        clock,
        ctx,
    );
    registry::record<T>(series_registry, series_id, string::utf8(symbol), strike_usd, expiry_ms);
}

/// Point a wound-down series at a new strike and expiry, in place.
///
/// Reset rather than replace, deliberately: the `Series` keeps its object id,
/// so every reference to it survives — the registry entry, and more to the
/// point the DeepBook pool, which is keyed on the coin type and cost 500 DEEP
/// to create. Re-arming is what makes the marker set a ceiling on concurrent
/// series rather than on how many can ever exist.
///
/// The three assertions are the whole safety argument. A series may only be
/// re-armed once it has settled, once every option token has been burned, and
/// once every satoshi it owed has been reclaimed — at which point nothing in
/// the vault is accounted against it and the old strike binds nobody.
public fun rearm_series<C, T>(
    _admin: &AdminCap,
    series_registry: &mut Registry,
    series: &mut Series<C, T>,
    strike_usd: u64,
    expiry_ms: u64,
    clock: &Clock,
) {
    assert!(series.settled, ENotSettled);
    assert!(series.treasury.total_supply() == 0, ESupplyOutstanding);
    assert!(series.total_reclaimed == series.total_written, ECollateralOutstanding);
    assert!(strike_usd > 0, EZeroStrike);
    assert!(expiry_ms > clock.timestamp_ms(), EExpiryInPast);

    series.strike_usd = strike_usd;
    series.expiry_ms = expiry_ms;
    series.settled = false;
    series.settlement_usd = 0;
    series.settlement_observed_at_ms = 0;
    series.settlement_source = string::utf8(b"");
    // Per-arm counters. The vault's own locked/released totals stay cumulative;
    // these describe the series a reader is actually looking at.
    series.total_written = 0;
    series.total_exercised = 0;
    series.total_reclaimed = 0;

    registry::rearm<T>(series_registry, strike_usd, expiry_ms);
    events::series_initialised(object::id(series), series.symbol, strike_usd, expiry_ms);
}

/// Record the settlement price. Permissionless once the series has expired —
/// there is nothing to trust the caller with, because the price comes from the
/// feed and the freshness bounds are enforced there.
public fun settle_series<C, T>(
    series: &mut Series<C, T>,
    feed: &PriceFeed,
    clock: &Clock,
    ctx: &TxContext,
) {
    assert!(!series.settled, EAlreadySettled);
    assert!(clock.timestamp_ms() >= series.expiry_ms, ENotExpired);

    let (price, observed_at, source) = oracle::settlement_price(feed, series.expiry_ms);

    series.settled = true;
    series.settlement_usd = price;
    series.settlement_observed_at_ms = observed_at;
    series.settlement_source = source;

    events::series_settled(
        object::id(series),
        series.strike_usd,
        price,
        observed_at,
        source,
        ctx.sender(),
    );
}

// ── Writing ───────────────────────────────────────────────────────────────

/// Lock collateral, mint the matching option tokens, and hand back both the
/// tokens (to sell) and the position (to reclaim against later).
public fun write_call<C, T>(
    vault: &mut Vault<C>,
    series: &mut Series<C, T>,
    collateral: Coin<C>,
    clock: &Clock,
    ctx: &mut TxContext,
): (Coin<T>, WriterPosition<C, T>) {
    assert!(!series.settled, EAlreadySettled);
    let now = clock.timestamp_ms();
    assert!(now < series.expiry_ms, ESeriesExpired);

    let amount = collateral.value();
    assert!(amount > 0, EZeroAmount);

    vault.deposit<C, T>(collateral.into_balance());
    series.total_written = series.total_written + amount;

    // 1:1, by construction. This is the line that makes "fully collateralised"
    // a property of the code rather than a claim in a README.
    let tokens = series.treasury.mint(amount, ctx);

    let position = WriterPosition<C, T> {
        id: object::new(ctx),
        series: object::id(series),
        collateral: amount,
        written_at_ms: now,
    };

    events::call_written(
        object::id(series),
        ctx.sender(),
        object::id(&position),
        amount,
        amount,
        now,
    );

    (tokens, position)
}

// ── Settlement claims ─────────────────────────────────────────────────────

/// Burn option tokens and take the intrinsic value out of collateral.
///
/// Works for both branches. Out of the money the payout is zero and the coin
/// comes back empty — the tokens are still burned, which is what lets the
/// series wind down cleanly rather than leaving worthless supply outstanding.
public fun exercise<C, T>(
    vault: &mut Vault<C>,
    series: &mut Series<C, T>,
    tokens: Coin<T>,
    ctx: &mut TxContext,
): Coin<C> {
    assert!(series.settled, ENotSettled);

    let units = tokens.value();
    assert!(units > 0, EZeroAmount);
    series.treasury.burn(tokens);

    let payout = payout_for(units, series.strike_usd, series.settlement_usd);
    series.total_exercised = series.total_exercised + units;

    events::option_exercised(object::id(series), ctx.sender(), units, payout);

    coin::from_balance(vault.release<C, T>(payout), ctx)
}

/// Close a writer position and take back what settlement left.
///
/// The position is consumed, so a second reclaim is not merely rejected — it
/// has nothing to be called on.
public fun reclaim_collateral<C, T>(
    vault: &mut Vault<C>,
    series: &mut Series<C, T>,
    position: WriterPosition<C, T>,
    ctx: &mut TxContext,
): Coin<C> {
    assert!(series.settled, ENotSettled);

    let WriterPosition { id, series: series_id, collateral, written_at_ms: _ } = position;
    assert!(series_id == object::id(series), EWrongSeries);
    let position_id = id.to_inner();
    id.delete();

    let deduction = deduction_for(collateral, series.strike_usd, series.settlement_usd);
    let returned = collateral - deduction;
    series.total_reclaimed = series.total_reclaimed + collateral;

    events::collateral_reclaimed(
        object::id(series),
        ctx.sender(),
        position_id,
        collateral,
        deduction,
        returned,
    );

    coin::from_balance(vault.release<C, T>(returned), ctx)
}

// ── The arithmetic ────────────────────────────────────────────────────────

/// What a holder receives per `units` of option token. Rounds down.
///
/// `u128` intermediates are load-bearing: 21,000,000 BTC in satoshis is
/// 2.1e15, and a five-figure `S - K` in cents takes the product past `u64`
/// long before the division brings it back.
public fun payout_for(units: u64, strike_usd: u64, settlement_usd: u64): u64 {
    if (settlement_usd <= strike_usd) return 0;
    let intrinsic = ((settlement_usd - strike_usd) as u128);
    (((units as u128) * intrinsic) / (settlement_usd as u128)) as u64
}

/// What settlement costs a writer who locked `collateral`. Rounds up. See the
/// module docs for why this cannot be a floor.
public fun deduction_for(collateral: u64, strike_usd: u64, settlement_usd: u64): u64 {
    if (settlement_usd <= strike_usd) return 0;
    let intrinsic = ((settlement_usd - strike_usd) as u128);
    let denominator = (settlement_usd as u128);
    let numerator = (collateral as u128) * intrinsic;
    (((numerator + denominator - 1) / denominator) as u64)
}

/// Break-even for a writer, in the same 2-dp USD fixed point as the strike:
/// the settlement price at which the premium received exactly offsets the
/// collateral given up. Advisory, and computed here so the UI and any future
/// on-chain consumer cannot drift apart.
public fun break_even_usd(strike_usd: u64, premium_usd: u64): u64 {
    strike_usd + premium_usd
}

// ── Views ─────────────────────────────────────────────────────────────────

public fun symbol<C, T>(series: &Series<C, T>): String { series.symbol }

public fun strike_usd<C, T>(series: &Series<C, T>): u64 { series.strike_usd }

public fun expiry_ms<C, T>(series: &Series<C, T>): u64 { series.expiry_ms }

public fun is_settled<C, T>(series: &Series<C, T>): bool { series.settled }

public fun settlement_usd<C, T>(series: &Series<C, T>): u64 { series.settlement_usd }

public fun settlement_observed_at_ms<C, T>(series: &Series<C, T>): u64 {
    series.settlement_observed_at_ms
}

public fun settlement_source<C, T>(series: &Series<C, T>): String { series.settlement_source }

public fun total_written<C, T>(series: &Series<C, T>): u64 { series.total_written }

public fun total_exercised<C, T>(series: &Series<C, T>): u64 { series.total_exercised }

public fun total_reclaimed<C, T>(series: &Series<C, T>): u64 { series.total_reclaimed }

/// Option tokens still outstanding, i.e. written and not yet exercised.
public fun outstanding_supply<C, T>(series: &Series<C, T>): u64 {
    series.treasury.total_supply()
}

public fun is_expired<C, T>(series: &Series<C, T>, clock: &Clock): bool {
    clock.timestamp_ms() >= series.expiry_ms
}

public fun position_series<C, T>(position: &WriterPosition<C, T>): ID { position.series }

public fun position_collateral<C, T>(position: &WriterPosition<C, T>): u64 {
    position.collateral
}

public fun position_written_at_ms<C, T>(position: &WriterPosition<C, T>): u64 {
    position.written_at_ms
}
