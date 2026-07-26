/// Marker types for dynamically created series, and the currency mint for each.
///
/// # Why these exist at all
///
/// A tradeable option has to be a real `Coin<T>`, and `T` has to be a type that
/// exists in published bytecode — Move cannot synthesise a type at runtime, and
/// neither can a programmable transaction, whose type arguments are resolved
/// against modules already on chain. So something must be declared ahead of
/// time. These are that something.
///
/// # Why they are not modules any more
///
/// They used to be. `coin::create_currency` needs a one-time witness, a witness
/// must be a module's `init` witness, and so every coin type needed its own
/// module and every new series needed a package publish. `coin_registry::
/// new_currency` takes no witness and can be called at any point after publish,
/// which collapses all of that into the declarations below.
///
/// # Why there is one mint function per marker
///
/// Sui's verifier rejects `new_currency<T>` unless `T` is declared in the
/// calling module (error E02010), so a single generic `mint_cap<T>` is not
/// constructible — the call has to sit next to the struct. Hence the repetition
/// below, which is generated rather than written.
///
/// The cap returned is handed straight to `covered_call::create_series` in the
/// same transaction, where it is locked inside the shared `Series` and can
/// never be held by an address again.
///
/// # Why thirty-two is enough
///
/// A marker is occupied only while a series backed by it is live. Once a series
/// has settled, burned its supply and returned every satoshi it owed,
/// `covered_call::rearm_series` resets it in place with a new strike and expiry
/// — so this is a ceiling on *concurrent* series, not on how many can ever be
/// created. Re-arming also keeps the coin type, and therefore keeps the
/// DeepBook pool that was paid for in DEEP the first time round.
module satoshiflow::markers;

use sui::coin::TreasuryCap;
use sui::coin_registry::{Self, CoinRegistry};

/// Eight decimals, matching hBTC. One unit of an option is backed by exactly
/// one satoshi, and any other scale would put a conversion factor in the
/// middle of the settlement arithmetic.
const DECIMALS: u8 = 8;

public struct SF_01 has key { id: UID }

public fun mint_cap_01(
    coins: &mut CoinRegistry,
    symbol: vector<u8>,
    name: vector<u8>,
    description: vector<u8>,
    ctx: &mut TxContext,
): TreasuryCap<SF_01> {
    let (builder, treasury) = coin_registry::new_currency<SF_01>(
        coins,
        DECIMALS,
        symbol.to_string(),
        name.to_string(),
        description.to_string(),
        b"".to_string(),
        ctx,
    );
    // Nothing ever renames these coins, so keeping a MetadataCap would create
    // an authority with no use and an owner to lose it.
    coin_registry::finalize_and_delete_metadata_cap(builder, ctx);
    treasury
}

public struct SF_02 has key { id: UID }

public fun mint_cap_02(
    coins: &mut CoinRegistry,
    symbol: vector<u8>,
    name: vector<u8>,
    description: vector<u8>,
    ctx: &mut TxContext,
): TreasuryCap<SF_02> {
    let (builder, treasury) = coin_registry::new_currency<SF_02>(
        coins,
        DECIMALS,
        symbol.to_string(),
        name.to_string(),
        description.to_string(),
        b"".to_string(),
        ctx,
    );
    // Nothing ever renames these coins, so keeping a MetadataCap would create
    // an authority with no use and an owner to lose it.
    coin_registry::finalize_and_delete_metadata_cap(builder, ctx);
    treasury
}

public struct SF_03 has key { id: UID }

public fun mint_cap_03(
    coins: &mut CoinRegistry,
    symbol: vector<u8>,
    name: vector<u8>,
    description: vector<u8>,
    ctx: &mut TxContext,
): TreasuryCap<SF_03> {
    let (builder, treasury) = coin_registry::new_currency<SF_03>(
        coins,
        DECIMALS,
        symbol.to_string(),
        name.to_string(),
        description.to_string(),
        b"".to_string(),
        ctx,
    );
    // Nothing ever renames these coins, so keeping a MetadataCap would create
    // an authority with no use and an owner to lose it.
    coin_registry::finalize_and_delete_metadata_cap(builder, ctx);
    treasury
}

public struct SF_04 has key { id: UID }

public fun mint_cap_04(
    coins: &mut CoinRegistry,
    symbol: vector<u8>,
    name: vector<u8>,
    description: vector<u8>,
    ctx: &mut TxContext,
): TreasuryCap<SF_04> {
    let (builder, treasury) = coin_registry::new_currency<SF_04>(
        coins,
        DECIMALS,
        symbol.to_string(),
        name.to_string(),
        description.to_string(),
        b"".to_string(),
        ctx,
    );
    // Nothing ever renames these coins, so keeping a MetadataCap would create
    // an authority with no use and an owner to lose it.
    coin_registry::finalize_and_delete_metadata_cap(builder, ctx);
    treasury
}

public struct SF_05 has key { id: UID }

public fun mint_cap_05(
    coins: &mut CoinRegistry,
    symbol: vector<u8>,
    name: vector<u8>,
    description: vector<u8>,
    ctx: &mut TxContext,
): TreasuryCap<SF_05> {
    let (builder, treasury) = coin_registry::new_currency<SF_05>(
        coins,
        DECIMALS,
        symbol.to_string(),
        name.to_string(),
        description.to_string(),
        b"".to_string(),
        ctx,
    );
    // Nothing ever renames these coins, so keeping a MetadataCap would create
    // an authority with no use and an owner to lose it.
    coin_registry::finalize_and_delete_metadata_cap(builder, ctx);
    treasury
}

public struct SF_06 has key { id: UID }

public fun mint_cap_06(
    coins: &mut CoinRegistry,
    symbol: vector<u8>,
    name: vector<u8>,
    description: vector<u8>,
    ctx: &mut TxContext,
): TreasuryCap<SF_06> {
    let (builder, treasury) = coin_registry::new_currency<SF_06>(
        coins,
        DECIMALS,
        symbol.to_string(),
        name.to_string(),
        description.to_string(),
        b"".to_string(),
        ctx,
    );
    // Nothing ever renames these coins, so keeping a MetadataCap would create
    // an authority with no use and an owner to lose it.
    coin_registry::finalize_and_delete_metadata_cap(builder, ctx);
    treasury
}

public struct SF_07 has key { id: UID }

public fun mint_cap_07(
    coins: &mut CoinRegistry,
    symbol: vector<u8>,
    name: vector<u8>,
    description: vector<u8>,
    ctx: &mut TxContext,
): TreasuryCap<SF_07> {
    let (builder, treasury) = coin_registry::new_currency<SF_07>(
        coins,
        DECIMALS,
        symbol.to_string(),
        name.to_string(),
        description.to_string(),
        b"".to_string(),
        ctx,
    );
    // Nothing ever renames these coins, so keeping a MetadataCap would create
    // an authority with no use and an owner to lose it.
    coin_registry::finalize_and_delete_metadata_cap(builder, ctx);
    treasury
}

public struct SF_08 has key { id: UID }

public fun mint_cap_08(
    coins: &mut CoinRegistry,
    symbol: vector<u8>,
    name: vector<u8>,
    description: vector<u8>,
    ctx: &mut TxContext,
): TreasuryCap<SF_08> {
    let (builder, treasury) = coin_registry::new_currency<SF_08>(
        coins,
        DECIMALS,
        symbol.to_string(),
        name.to_string(),
        description.to_string(),
        b"".to_string(),
        ctx,
    );
    // Nothing ever renames these coins, so keeping a MetadataCap would create
    // an authority with no use and an owner to lose it.
    coin_registry::finalize_and_delete_metadata_cap(builder, ctx);
    treasury
}

public struct SF_09 has key { id: UID }

public fun mint_cap_09(
    coins: &mut CoinRegistry,
    symbol: vector<u8>,
    name: vector<u8>,
    description: vector<u8>,
    ctx: &mut TxContext,
): TreasuryCap<SF_09> {
    let (builder, treasury) = coin_registry::new_currency<SF_09>(
        coins,
        DECIMALS,
        symbol.to_string(),
        name.to_string(),
        description.to_string(),
        b"".to_string(),
        ctx,
    );
    // Nothing ever renames these coins, so keeping a MetadataCap would create
    // an authority with no use and an owner to lose it.
    coin_registry::finalize_and_delete_metadata_cap(builder, ctx);
    treasury
}

public struct SF_10 has key { id: UID }

public fun mint_cap_10(
    coins: &mut CoinRegistry,
    symbol: vector<u8>,
    name: vector<u8>,
    description: vector<u8>,
    ctx: &mut TxContext,
): TreasuryCap<SF_10> {
    let (builder, treasury) = coin_registry::new_currency<SF_10>(
        coins,
        DECIMALS,
        symbol.to_string(),
        name.to_string(),
        description.to_string(),
        b"".to_string(),
        ctx,
    );
    // Nothing ever renames these coins, so keeping a MetadataCap would create
    // an authority with no use and an owner to lose it.
    coin_registry::finalize_and_delete_metadata_cap(builder, ctx);
    treasury
}

public struct SF_11 has key { id: UID }

public fun mint_cap_11(
    coins: &mut CoinRegistry,
    symbol: vector<u8>,
    name: vector<u8>,
    description: vector<u8>,
    ctx: &mut TxContext,
): TreasuryCap<SF_11> {
    let (builder, treasury) = coin_registry::new_currency<SF_11>(
        coins,
        DECIMALS,
        symbol.to_string(),
        name.to_string(),
        description.to_string(),
        b"".to_string(),
        ctx,
    );
    // Nothing ever renames these coins, so keeping a MetadataCap would create
    // an authority with no use and an owner to lose it.
    coin_registry::finalize_and_delete_metadata_cap(builder, ctx);
    treasury
}

public struct SF_12 has key { id: UID }

public fun mint_cap_12(
    coins: &mut CoinRegistry,
    symbol: vector<u8>,
    name: vector<u8>,
    description: vector<u8>,
    ctx: &mut TxContext,
): TreasuryCap<SF_12> {
    let (builder, treasury) = coin_registry::new_currency<SF_12>(
        coins,
        DECIMALS,
        symbol.to_string(),
        name.to_string(),
        description.to_string(),
        b"".to_string(),
        ctx,
    );
    // Nothing ever renames these coins, so keeping a MetadataCap would create
    // an authority with no use and an owner to lose it.
    coin_registry::finalize_and_delete_metadata_cap(builder, ctx);
    treasury
}

public struct SF_13 has key { id: UID }

public fun mint_cap_13(
    coins: &mut CoinRegistry,
    symbol: vector<u8>,
    name: vector<u8>,
    description: vector<u8>,
    ctx: &mut TxContext,
): TreasuryCap<SF_13> {
    let (builder, treasury) = coin_registry::new_currency<SF_13>(
        coins,
        DECIMALS,
        symbol.to_string(),
        name.to_string(),
        description.to_string(),
        b"".to_string(),
        ctx,
    );
    // Nothing ever renames these coins, so keeping a MetadataCap would create
    // an authority with no use and an owner to lose it.
    coin_registry::finalize_and_delete_metadata_cap(builder, ctx);
    treasury
}

public struct SF_14 has key { id: UID }

public fun mint_cap_14(
    coins: &mut CoinRegistry,
    symbol: vector<u8>,
    name: vector<u8>,
    description: vector<u8>,
    ctx: &mut TxContext,
): TreasuryCap<SF_14> {
    let (builder, treasury) = coin_registry::new_currency<SF_14>(
        coins,
        DECIMALS,
        symbol.to_string(),
        name.to_string(),
        description.to_string(),
        b"".to_string(),
        ctx,
    );
    // Nothing ever renames these coins, so keeping a MetadataCap would create
    // an authority with no use and an owner to lose it.
    coin_registry::finalize_and_delete_metadata_cap(builder, ctx);
    treasury
}

public struct SF_15 has key { id: UID }

public fun mint_cap_15(
    coins: &mut CoinRegistry,
    symbol: vector<u8>,
    name: vector<u8>,
    description: vector<u8>,
    ctx: &mut TxContext,
): TreasuryCap<SF_15> {
    let (builder, treasury) = coin_registry::new_currency<SF_15>(
        coins,
        DECIMALS,
        symbol.to_string(),
        name.to_string(),
        description.to_string(),
        b"".to_string(),
        ctx,
    );
    // Nothing ever renames these coins, so keeping a MetadataCap would create
    // an authority with no use and an owner to lose it.
    coin_registry::finalize_and_delete_metadata_cap(builder, ctx);
    treasury
}

public struct SF_16 has key { id: UID }

public fun mint_cap_16(
    coins: &mut CoinRegistry,
    symbol: vector<u8>,
    name: vector<u8>,
    description: vector<u8>,
    ctx: &mut TxContext,
): TreasuryCap<SF_16> {
    let (builder, treasury) = coin_registry::new_currency<SF_16>(
        coins,
        DECIMALS,
        symbol.to_string(),
        name.to_string(),
        description.to_string(),
        b"".to_string(),
        ctx,
    );
    // Nothing ever renames these coins, so keeping a MetadataCap would create
    // an authority with no use and an owner to lose it.
    coin_registry::finalize_and_delete_metadata_cap(builder, ctx);
    treasury
}

public struct SF_17 has key { id: UID }

public fun mint_cap_17(
    coins: &mut CoinRegistry,
    symbol: vector<u8>,
    name: vector<u8>,
    description: vector<u8>,
    ctx: &mut TxContext,
): TreasuryCap<SF_17> {
    let (builder, treasury) = coin_registry::new_currency<SF_17>(
        coins,
        DECIMALS,
        symbol.to_string(),
        name.to_string(),
        description.to_string(),
        b"".to_string(),
        ctx,
    );
    // Nothing ever renames these coins, so keeping a MetadataCap would create
    // an authority with no use and an owner to lose it.
    coin_registry::finalize_and_delete_metadata_cap(builder, ctx);
    treasury
}

public struct SF_18 has key { id: UID }

public fun mint_cap_18(
    coins: &mut CoinRegistry,
    symbol: vector<u8>,
    name: vector<u8>,
    description: vector<u8>,
    ctx: &mut TxContext,
): TreasuryCap<SF_18> {
    let (builder, treasury) = coin_registry::new_currency<SF_18>(
        coins,
        DECIMALS,
        symbol.to_string(),
        name.to_string(),
        description.to_string(),
        b"".to_string(),
        ctx,
    );
    // Nothing ever renames these coins, so keeping a MetadataCap would create
    // an authority with no use and an owner to lose it.
    coin_registry::finalize_and_delete_metadata_cap(builder, ctx);
    treasury
}

public struct SF_19 has key { id: UID }

public fun mint_cap_19(
    coins: &mut CoinRegistry,
    symbol: vector<u8>,
    name: vector<u8>,
    description: vector<u8>,
    ctx: &mut TxContext,
): TreasuryCap<SF_19> {
    let (builder, treasury) = coin_registry::new_currency<SF_19>(
        coins,
        DECIMALS,
        symbol.to_string(),
        name.to_string(),
        description.to_string(),
        b"".to_string(),
        ctx,
    );
    // Nothing ever renames these coins, so keeping a MetadataCap would create
    // an authority with no use and an owner to lose it.
    coin_registry::finalize_and_delete_metadata_cap(builder, ctx);
    treasury
}

public struct SF_20 has key { id: UID }

public fun mint_cap_20(
    coins: &mut CoinRegistry,
    symbol: vector<u8>,
    name: vector<u8>,
    description: vector<u8>,
    ctx: &mut TxContext,
): TreasuryCap<SF_20> {
    let (builder, treasury) = coin_registry::new_currency<SF_20>(
        coins,
        DECIMALS,
        symbol.to_string(),
        name.to_string(),
        description.to_string(),
        b"".to_string(),
        ctx,
    );
    // Nothing ever renames these coins, so keeping a MetadataCap would create
    // an authority with no use and an owner to lose it.
    coin_registry::finalize_and_delete_metadata_cap(builder, ctx);
    treasury
}

public struct SF_21 has key { id: UID }

public fun mint_cap_21(
    coins: &mut CoinRegistry,
    symbol: vector<u8>,
    name: vector<u8>,
    description: vector<u8>,
    ctx: &mut TxContext,
): TreasuryCap<SF_21> {
    let (builder, treasury) = coin_registry::new_currency<SF_21>(
        coins,
        DECIMALS,
        symbol.to_string(),
        name.to_string(),
        description.to_string(),
        b"".to_string(),
        ctx,
    );
    // Nothing ever renames these coins, so keeping a MetadataCap would create
    // an authority with no use and an owner to lose it.
    coin_registry::finalize_and_delete_metadata_cap(builder, ctx);
    treasury
}

public struct SF_22 has key { id: UID }

public fun mint_cap_22(
    coins: &mut CoinRegistry,
    symbol: vector<u8>,
    name: vector<u8>,
    description: vector<u8>,
    ctx: &mut TxContext,
): TreasuryCap<SF_22> {
    let (builder, treasury) = coin_registry::new_currency<SF_22>(
        coins,
        DECIMALS,
        symbol.to_string(),
        name.to_string(),
        description.to_string(),
        b"".to_string(),
        ctx,
    );
    // Nothing ever renames these coins, so keeping a MetadataCap would create
    // an authority with no use and an owner to lose it.
    coin_registry::finalize_and_delete_metadata_cap(builder, ctx);
    treasury
}

public struct SF_23 has key { id: UID }

public fun mint_cap_23(
    coins: &mut CoinRegistry,
    symbol: vector<u8>,
    name: vector<u8>,
    description: vector<u8>,
    ctx: &mut TxContext,
): TreasuryCap<SF_23> {
    let (builder, treasury) = coin_registry::new_currency<SF_23>(
        coins,
        DECIMALS,
        symbol.to_string(),
        name.to_string(),
        description.to_string(),
        b"".to_string(),
        ctx,
    );
    // Nothing ever renames these coins, so keeping a MetadataCap would create
    // an authority with no use and an owner to lose it.
    coin_registry::finalize_and_delete_metadata_cap(builder, ctx);
    treasury
}

public struct SF_24 has key { id: UID }

public fun mint_cap_24(
    coins: &mut CoinRegistry,
    symbol: vector<u8>,
    name: vector<u8>,
    description: vector<u8>,
    ctx: &mut TxContext,
): TreasuryCap<SF_24> {
    let (builder, treasury) = coin_registry::new_currency<SF_24>(
        coins,
        DECIMALS,
        symbol.to_string(),
        name.to_string(),
        description.to_string(),
        b"".to_string(),
        ctx,
    );
    // Nothing ever renames these coins, so keeping a MetadataCap would create
    // an authority with no use and an owner to lose it.
    coin_registry::finalize_and_delete_metadata_cap(builder, ctx);
    treasury
}

public struct SF_25 has key { id: UID }

public fun mint_cap_25(
    coins: &mut CoinRegistry,
    symbol: vector<u8>,
    name: vector<u8>,
    description: vector<u8>,
    ctx: &mut TxContext,
): TreasuryCap<SF_25> {
    let (builder, treasury) = coin_registry::new_currency<SF_25>(
        coins,
        DECIMALS,
        symbol.to_string(),
        name.to_string(),
        description.to_string(),
        b"".to_string(),
        ctx,
    );
    // Nothing ever renames these coins, so keeping a MetadataCap would create
    // an authority with no use and an owner to lose it.
    coin_registry::finalize_and_delete_metadata_cap(builder, ctx);
    treasury
}

public struct SF_26 has key { id: UID }

public fun mint_cap_26(
    coins: &mut CoinRegistry,
    symbol: vector<u8>,
    name: vector<u8>,
    description: vector<u8>,
    ctx: &mut TxContext,
): TreasuryCap<SF_26> {
    let (builder, treasury) = coin_registry::new_currency<SF_26>(
        coins,
        DECIMALS,
        symbol.to_string(),
        name.to_string(),
        description.to_string(),
        b"".to_string(),
        ctx,
    );
    // Nothing ever renames these coins, so keeping a MetadataCap would create
    // an authority with no use and an owner to lose it.
    coin_registry::finalize_and_delete_metadata_cap(builder, ctx);
    treasury
}

public struct SF_27 has key { id: UID }

public fun mint_cap_27(
    coins: &mut CoinRegistry,
    symbol: vector<u8>,
    name: vector<u8>,
    description: vector<u8>,
    ctx: &mut TxContext,
): TreasuryCap<SF_27> {
    let (builder, treasury) = coin_registry::new_currency<SF_27>(
        coins,
        DECIMALS,
        symbol.to_string(),
        name.to_string(),
        description.to_string(),
        b"".to_string(),
        ctx,
    );
    // Nothing ever renames these coins, so keeping a MetadataCap would create
    // an authority with no use and an owner to lose it.
    coin_registry::finalize_and_delete_metadata_cap(builder, ctx);
    treasury
}

public struct SF_28 has key { id: UID }

public fun mint_cap_28(
    coins: &mut CoinRegistry,
    symbol: vector<u8>,
    name: vector<u8>,
    description: vector<u8>,
    ctx: &mut TxContext,
): TreasuryCap<SF_28> {
    let (builder, treasury) = coin_registry::new_currency<SF_28>(
        coins,
        DECIMALS,
        symbol.to_string(),
        name.to_string(),
        description.to_string(),
        b"".to_string(),
        ctx,
    );
    // Nothing ever renames these coins, so keeping a MetadataCap would create
    // an authority with no use and an owner to lose it.
    coin_registry::finalize_and_delete_metadata_cap(builder, ctx);
    treasury
}

public struct SF_29 has key { id: UID }

public fun mint_cap_29(
    coins: &mut CoinRegistry,
    symbol: vector<u8>,
    name: vector<u8>,
    description: vector<u8>,
    ctx: &mut TxContext,
): TreasuryCap<SF_29> {
    let (builder, treasury) = coin_registry::new_currency<SF_29>(
        coins,
        DECIMALS,
        symbol.to_string(),
        name.to_string(),
        description.to_string(),
        b"".to_string(),
        ctx,
    );
    // Nothing ever renames these coins, so keeping a MetadataCap would create
    // an authority with no use and an owner to lose it.
    coin_registry::finalize_and_delete_metadata_cap(builder, ctx);
    treasury
}

public struct SF_30 has key { id: UID }

public fun mint_cap_30(
    coins: &mut CoinRegistry,
    symbol: vector<u8>,
    name: vector<u8>,
    description: vector<u8>,
    ctx: &mut TxContext,
): TreasuryCap<SF_30> {
    let (builder, treasury) = coin_registry::new_currency<SF_30>(
        coins,
        DECIMALS,
        symbol.to_string(),
        name.to_string(),
        description.to_string(),
        b"".to_string(),
        ctx,
    );
    // Nothing ever renames these coins, so keeping a MetadataCap would create
    // an authority with no use and an owner to lose it.
    coin_registry::finalize_and_delete_metadata_cap(builder, ctx);
    treasury
}

public struct SF_31 has key { id: UID }

public fun mint_cap_31(
    coins: &mut CoinRegistry,
    symbol: vector<u8>,
    name: vector<u8>,
    description: vector<u8>,
    ctx: &mut TxContext,
): TreasuryCap<SF_31> {
    let (builder, treasury) = coin_registry::new_currency<SF_31>(
        coins,
        DECIMALS,
        symbol.to_string(),
        name.to_string(),
        description.to_string(),
        b"".to_string(),
        ctx,
    );
    // Nothing ever renames these coins, so keeping a MetadataCap would create
    // an authority with no use and an owner to lose it.
    coin_registry::finalize_and_delete_metadata_cap(builder, ctx);
    treasury
}

public struct SF_32 has key { id: UID }

public fun mint_cap_32(
    coins: &mut CoinRegistry,
    symbol: vector<u8>,
    name: vector<u8>,
    description: vector<u8>,
    ctx: &mut TxContext,
): TreasuryCap<SF_32> {
    let (builder, treasury) = coin_registry::new_currency<SF_32>(
        coins,
        DECIMALS,
        symbol.to_string(),
        name.to_string(),
        description.to_string(),
        b"".to_string(),
        ctx,
    );
    // Nothing ever renames these coins, so keeping a MetadataCap would create
    // an authority with no use and an owner to lose it.
    coin_registry::finalize_and_delete_metadata_cap(builder, ctx);
    treasury
}

