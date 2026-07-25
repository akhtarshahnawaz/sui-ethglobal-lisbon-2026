/// The collateral vault behind every SatoshiFlow covered call.
///
/// # Trust model — the first thing to check
///
/// `AdminCap` governs the **series lifecycle only**: creating a vault and
/// registering a new option series against it. There is deliberately **no
/// function anywhere in this module that takes an `AdminCap` and moves
/// collateral**. Grep for it. The only two functions that touch `funds` are
/// `deposit` and `release`, both `public(package)`, both callable only from
/// `satoshiflow::covered_call`, where every release is arithmetic over a
/// settled series rather than a decision anyone gets to make.
///
/// Losing the `AdminCap` would mean no new series could be created. It would
/// not put a single satoshi of user collateral at risk.
///
/// # The invariant
///
/// At the end of every operation:
///
/// ```text
/// funds.value() >= obligations
/// ```
///
/// where `obligations` is the sum, over all registered series, of collateral
/// locked and not yet released. It is asserted, not assumed — see
/// `assert_solvent`.
///
/// Rounding in `covered_call` always leaves the dust with the pool, but the
/// dust is never written off — it stays counted in `obligations` even after
/// the series it came from is fully wound down. So the invariant normally
/// holds with *equality*, and the vault permanently claims to owe a handful of
/// satoshis it can never be asked to pay. That is the conservative direction,
/// and it is the direction to keep it in.
module satoshiflow::vault;

use std::type_name::{Self, TypeName};
use sui::balance::{Self, Balance};
use sui::table::{Self, Table};

// ── Errors ────────────────────────────────────────────────────────────────

/// A series with this option-token type is already registered on this vault.
const ESeriesAlreadyRegistered: u64 = 0;
/// No series is registered for this option-token type.
const ESeriesNotRegistered: u64 = 1;
/// The series does not have that much collateral outstanding.
const EInsufficientSeriesCollateral: u64 = 2;
/// The vault invariant would be violated. Should be unreachable.
const EInvariantViolated: u64 = 3;

// ── Types ─────────────────────────────────────────────────────────────────

/// Authority over the series lifecycle. Never over collateral.
public struct AdminCap has key, store {
    id: UID,
}

/// Per-series accounting. The coins themselves are pooled in `Vault.funds` —
/// they are fungible and segregating them would buy nothing — but the claim
/// each series has on that pool is tracked separately so that one series can
/// never spend another's collateral.
public struct SeriesAccount has store {
    /// Total ever locked by writers of this series.
    locked: u64,
    /// Total ever released, whether to holders exercising or writers
    /// reclaiming.
    released: u64,
}

public struct Vault<phantom C> has key {
    id: UID,
    funds: Balance<C>,
    /// Keyed by the option-token type, so `Series<C, SF_CALL_A>` and
    /// `Series<C, SF_CALL_B>` cannot collide.
    accounts: Table<TypeName, SeriesAccount>,
    /// Cached `sum(locked - released)`. Kept alongside the table so the
    /// invariant is a comparison rather than a table scan.
    obligations: u64,
}

// ── Publish ───────────────────────────────────────────────────────────────

fun init(ctx: &mut TxContext) {
    transfer::transfer(AdminCap { id: object::new(ctx) }, ctx.sender());
}

/// Create and share a vault for a collateral coin `C`. One per collateral
/// asset; SatoshiFlow uses exactly one, for hBTC.
public fun create<C>(_: &AdminCap, ctx: &mut TxContext) {
    transfer::share_object(Vault<C> {
        id: object::new(ctx),
        funds: balance::zero(),
        accounts: table::new(ctx),
        obligations: 0,
    });
}

/// Open the accounting slot for a new series. Called once, from
/// `covered_call::init_series`.
public(package) fun register_series<C, T>(vault: &mut Vault<C>) {
    let key = type_name::with_defining_ids<T>();
    assert!(!vault.accounts.contains(key), ESeriesAlreadyRegistered);
    vault.accounts.add(key, SeriesAccount { locked: 0, released: 0 });
}

// ── Collateral movement — package-internal, and this is the whole surface ──

public(package) fun deposit<C, T>(vault: &mut Vault<C>, funds: Balance<C>) {
    let key = type_name::with_defining_ids<T>();
    assert!(vault.accounts.contains(key), ESeriesNotRegistered);

    let amount = funds.value();
    vault.funds.join(funds);
    vault.obligations = vault.obligations + amount;

    let account = vault.accounts.borrow_mut(key);
    account.locked = account.locked + amount;

    assert_solvent(vault);
}

public(package) fun release<C, T>(vault: &mut Vault<C>, amount: u64): Balance<C> {
    let key = type_name::with_defining_ids<T>();
    assert!(vault.accounts.contains(key), ESeriesNotRegistered);

    let account = vault.accounts.borrow_mut(key);
    assert!(account.locked - account.released >= amount, EInsufficientSeriesCollateral);
    account.released = account.released + amount;

    vault.obligations = vault.obligations - amount;
    let out = vault.funds.split(amount);

    assert_solvent(vault);
    out
}

fun assert_solvent<C>(vault: &Vault<C>) {
    assert!(vault.funds.value() >= vault.obligations, EInvariantViolated);
}

// ── Views ─────────────────────────────────────────────────────────────────

public fun total_balance<C>(vault: &Vault<C>): u64 {
    vault.funds.value()
}

public fun obligations<C>(vault: &Vault<C>): u64 {
    vault.obligations
}

/// Slack in the invariant: collateral held beyond what the vault has booked
/// as owed.
///
/// In normal operation this is **zero**, and that is the interesting part.
/// Settlement rounding does leave dust in the pool, but the dust stays booked
/// as an obligation rather than being written off — the vault claims to owe
/// slightly more than it can ever be asked to pay, never slightly less. So a
/// positive number here does not mean "profit"; it means someone put coins in
/// through a path that did not account for them, and is worth investigating.
public fun surplus<C>(vault: &Vault<C>): u64 {
    vault.funds.value() - vault.obligations
}

public fun is_registered<C, T>(vault: &Vault<C>): bool {
    vault.accounts.contains(type_name::with_defining_ids<T>())
}

public fun series_locked<C, T>(vault: &Vault<C>): u64 {
    vault.accounts.borrow(type_name::with_defining_ids<T>()).locked
}

public fun series_released<C, T>(vault: &Vault<C>): u64 {
    vault.accounts.borrow(type_name::with_defining_ids<T>()).released
}

public fun series_outstanding<C, T>(vault: &Vault<C>): u64 {
    let account = vault.accounts.borrow(type_name::with_defining_ids<T>());
    account.locked - account.released
}

// ── Test support ──────────────────────────────────────────────────────────

#[test_only]
public fun init_for_testing(ctx: &mut TxContext) {
    init(ctx);
}

#[test_only]
public fun mint_admin_cap_for_testing(ctx: &mut TxContext): AdminCap {
    AdminCap { id: object::new(ctx) }
}
