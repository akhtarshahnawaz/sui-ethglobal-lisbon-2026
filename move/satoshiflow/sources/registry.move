/// The series registry.
///
/// # Why this exists
///
/// Without it, the set of live series is knowledge that lives in the frontend's
/// environment. Four ids in four variables, pasted by hand after a deploy, with
/// nothing on chain that could tell you what exists — and no way to add a fifth
/// without editing config and rebuilding. That is a demo, not a system.
///
/// With it, `create_series` records what it made and the app reads the list.
/// Adding a series changes nothing outside the chain.
///
/// # What a pool id is doing here
///
/// A series without a market is an option nobody can sell, so the DeepBook pool
/// belongs to the same record. It is optional because pool creation costs 500
/// DEEP and can therefore fail — or be deferred — without that being a reason
/// to lose the series. An entry with no pool renders as "no market yet" rather
/// than as an error.
module satoshiflow::registry;

use std::string::String;
use std::type_name::{Self, TypeName};
use satoshiflow::vault::AdminCap;

/// No entry for that coin type.
const EUnknownSeries: u64 = 0;
/// That marker already backs a live series. Re-arm it or use another.
const EMarkerInUse: u64 = 1;

public struct Registry has key {
    id: UID,
    /// Newest last. Small enough to return whole — this is a demo-scale set,
    /// bounded by the marker count, and pagination would cost more in
    /// complexity than the scan ever costs in gas.
    entries: vector<Entry>,
}

public struct Entry has store, copy, drop {
    series_id: ID,
    coin_type: TypeName,
    symbol: String,
    strike_usd: u64,
    expiry_ms: u64,
    /// The DeepBook pool for this series' premium market, once one exists.
    pool_id: Option<ID>,
    /// Reserved. Re-arming resets a series in place rather than releasing its
    /// marker, so nothing sets this today — it exists for a future path that
    /// hands a marker back to the pool instead of reusing it directly.
    retired: bool,
}

public fun create(_: &AdminCap, ctx: &mut TxContext) {
    transfer::share_object(Registry { id: object::new(ctx), entries: vector[] });
}

// ── Writes, all package-internal except the pool ──────────────────────────

public(package) fun record<T>(
    registry: &mut Registry,
    series_id: ID,
    symbol: String,
    strike_usd: u64,
    expiry_ms: u64,
) {
    let coin_type = type_name::with_defining_ids<T>();
    assert!(!is_live<T>(registry), EMarkerInUse);

    registry.entries.push_back(Entry {
        series_id,
        coin_type,
        symbol,
        strike_usd,
        expiry_ms,
        pool_id: option::none(),
        retired: false,
    });
}

/// Point an existing entry at a new strike and expiry, keeping its series id —
/// and therefore keeping whatever pool was already paid for.
public(package) fun rearm<T>(registry: &mut Registry, strike_usd: u64, expiry_ms: u64) {
    let index = index_of<T>(registry);
    let entry = &mut registry.entries[index];
    entry.strike_usd = strike_usd;
    entry.expiry_ms = expiry_ms;
    entry.retired = false;
}

/// Record the premium market. Separate from `record` because creating a pool
/// is a DeepBook call in its own transaction, and one that costs real DEEP.
public fun set_pool<T>(_: &AdminCap, registry: &mut Registry, pool_id: ID) {
    let index = index_of<T>(registry);
    registry.entries[index].pool_id = option::some(pool_id);
}

// ── Reads ─────────────────────────────────────────────────────────────────

public fun size(registry: &Registry): u64 {
    registry.entries.length()
}

public fun entry_at(registry: &Registry, index: u64): &Entry {
    &registry.entries[index]
}

public fun series_id(entry: &Entry): ID { entry.series_id }

public fun pool_id(entry: &Entry): Option<ID> { entry.pool_id }

public fun retired(entry: &Entry): bool { entry.retired }

/// Is this marker backing a series that has not been retired?
public fun is_live<T>(registry: &Registry): bool {
    let coin_type = type_name::with_defining_ids<T>();
    let mut i = 0;
    while (i < registry.entries.length()) {
        let entry = &registry.entries[i];
        if (entry.coin_type == coin_type && !entry.retired) return true;
        i = i + 1;
    };
    false
}

fun index_of<T>(registry: &Registry): u64 {
    let coin_type = type_name::with_defining_ids<T>();
    let mut i = 0;
    while (i < registry.entries.length()) {
        if (registry.entries[i].coin_type == coin_type) return i;
        i = i + 1;
    };
    abort EUnknownSeries
}

#[test_only]
public fun create_for_testing(ctx: &mut TxContext): Registry {
    Registry { id: object::new(ctx), entries: vector[] }
}

#[test_only]
public fun share_for_testing(registry: Registry) {
    transfer::share_object(registry);
}
