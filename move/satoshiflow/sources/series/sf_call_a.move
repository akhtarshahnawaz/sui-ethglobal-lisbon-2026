/// Option series A. The short-tenor series, expiring within the demo window so settlement can be shown live rather than described.
///
/// One module per series is not a stylistic choice. A tradeable option token
/// has to be a real `Coin<T>`, one coin type needs one one-time witness, and a
/// one-time witness needs its own module — so a series cannot be conjured at
/// runtime, it has to be published. The set of series is therefore fixed at
/// publish time, and only strike and expiry are left as parameters, set
/// against the live spot price when `covered_call::init_series` runs.
module satoshiflow::sf_call_a;

use sui::coin;

public struct SF_CALL_A has drop {}

// `coin::create_currency` is deprecated in favour of
// `coin_registry::new_currency_with_otw`. Kept deliberately: the registry path
// produces coins that land as *address balances* with no coin objects — which
// is exactly what hBTC does, and exactly what makes DeepBook's
// `depositIntoManager` awkward, since it wants a `Coin<T>` to hand over. The
// option tokens are traded far more often than they are held, so the classic
// coin-object representation is the right trade here.
#[allow(deprecated_usage)]
fun init(witness: SF_CALL_A, ctx: &mut TxContext) {
    let (treasury, metadata) = coin::create_currency(
        witness,
        // Same 8 decimals as hBTC, because one unit of this token is backed by
        // exactly one satoshi of collateral. Any other scale would put a
        // conversion factor in the middle of the settlement maths.
        8,
        b"sfCALL-A",
        b"SatoshiFlow Call A",
        b"Covered call on hBTC, cash-settled at expiry from collateral held by the SatoshiFlow vault.",
        option::none(),
        ctx,
    );
    transfer::public_freeze_object(metadata);

    // The publisher holds this only until `init_series` runs, which moves it
    // into the shared Series object. After that no address holds it and the
    // only path to minting is `write_call`, which locks collateral first.
    transfer::public_transfer(treasury, ctx.sender());
}

#[test_only]
public fun init_for_testing(ctx: &mut TxContext) {
    init(SF_CALL_A {}, ctx);
}
