/// Correctness tests for the covered-call core.
///
/// The settlement arithmetic tests check payouts to the satoshi against hand
/// calculations rather than against the implementation, so a sign error or a
/// rounding change cannot pass by agreeing with itself.
///
/// `test_solvency_survives_fragmented_writers` is the one that must never be
/// skipped: it is the test that fails if the rounding directions are ever
/// "simplified" to match each other.
#[test_only]
module satoshiflow::covered_call_tests;

use sui::address;
use sui::clock::{Self, Clock};
use sui::coin::{Self, Coin};
use sui::test_scenario::{Self as ts, Scenario};
use satoshiflow::covered_call::{Self, Series, WriterPosition};
use satoshiflow::oracle::{Self, PriceFeed, OracleCap};
use satoshiflow::registry;
use satoshiflow::vault::{Self, Vault, AdminCap};

/// Stand-in for hBTC. Same 8 decimals, so the numbers below are satoshis.
public struct TEST_BTC has drop {}

/// Stand-in for one of the `SF_CALL_*` option tokens.
public struct TEST_CALL has drop {}

/// A second series, for the accounting-isolation test.
public struct TEST_CALL_2 has drop {}

const ADMIN: address = @0xA1;
const WRITER: address = @0xB1;
const WRITER2: address = @0xB2;
const HOLDER: address = @0xC1;
const RANDOM: address = @0xD1;

const HOUR: u64 = 3_600_000;
const T0: u64 = 1_800_000_000_000;
const EXPIRY: u64 = 1_800_003_600_000; // T0 + 1h

/// $70,000.00 in 2-dp fixed point.
const STRIKE: u64 = 7_000_000;
/// 1.0 hBTC in satoshis.
const ONE_BTC: u64 = 100_000_000;

// ── Fixtures ──────────────────────────────────────────────────────────────

fun clock_at(scenario: &mut Scenario, ms: u64): Clock {
    let mut c = clock::create_for_testing(scenario.ctx());
    c.set_for_testing(ms);
    c
}

/// Publish, create the vault and feed, and initialise one series.
fun setup(strike_usd: u64, expiry_ms: u64): Scenario {
    let mut scenario = ts::begin(ADMIN);
    {
        vault::init_for_testing(scenario.ctx());
        oracle::init_for_testing(scenario.ctx());
    };

    scenario.next_tx(ADMIN);
    {
        let admin = scenario.take_from_sender<AdminCap>();
        let oracle_cap = scenario.take_from_sender<OracleCap>();
        vault::create<TEST_BTC>(&admin, scenario.ctx());
        oracle::create_feed(&oracle_cap, b"test:hand-fed", 6 * HOUR, scenario.ctx());
        scenario.return_to_sender(admin);
        scenario.return_to_sender(oracle_cap);
    };

    scenario.next_tx(ADMIN);
    {
        let admin = scenario.take_from_sender<AdminCap>();
        let mut vault = scenario.take_shared<Vault<TEST_BTC>>();
        let clock = clock_at(&mut scenario, T0);
        let treasury = coin::create_treasury_cap_for_testing<TEST_CALL>(scenario.ctx());
        covered_call::init_series<TEST_BTC, TEST_CALL>(
            &admin,
            &mut vault,
            treasury,
            b"sfCALL-T",
            strike_usd,
            expiry_ms,
            &clock,
            scenario.ctx(),
        );
        clock::destroy_for_testing(clock);
        ts::return_shared(vault);
        scenario.return_to_sender(admin);
    };

    scenario.next_tx(ADMIN);
    scenario
}

/// Write `amount` of collateral as `who`, keeping both the tokens and the
/// position with `who`.
fun write_as(scenario: &mut Scenario, who: address, amount: u64, now: u64) {
    scenario.next_tx(who);
    let mut vault = scenario.take_shared<Vault<TEST_BTC>>();
    let mut series = scenario.take_shared<Series<TEST_BTC, TEST_CALL>>();
    let clock = clock_at(scenario, now);
    let collateral = coin::mint_for_testing<TEST_BTC>(amount, scenario.ctx());

    let (tokens, position) = covered_call::write_call(
        &mut vault,
        &mut series,
        collateral,
        &clock,
        scenario.ctx(),
    );

    transfer::public_transfer(tokens, who);
    transfer::public_transfer(position, who);
    clock::destroy_for_testing(clock);
    ts::return_shared(vault);
    ts::return_shared(series);
}

/// Report a price and settle, as `who`.
fun settle_as(scenario: &mut Scenario, who: address, price_usd: u64, now: u64) {
    scenario.next_tx(ADMIN);
    {
        let oracle_cap = scenario.take_from_sender<OracleCap>();
        let mut feed = scenario.take_shared<PriceFeed>();
        let clock = clock_at(scenario, now);
        oracle::report(&oracle_cap, &mut feed, price_usd, &clock);
        clock::destroy_for_testing(clock);
        ts::return_shared(feed);
        scenario.return_to_sender(oracle_cap);
    };

    scenario.next_tx(who);
    {
        let mut series = scenario.take_shared<Series<TEST_BTC, TEST_CALL>>();
        let feed = scenario.take_shared<PriceFeed>();
        let clock = clock_at(scenario, now);
        covered_call::settle_series(&mut series, &feed, &clock, scenario.ctx());
        clock::destroy_for_testing(clock);
        ts::return_shared(feed);
        ts::return_shared(series);
    };
}

// ── The arithmetic, against hand calculations ─────────────────────────────

#[test]
fun payout_matches_hand_calculation() {
    // The worked example from the design doc: 1 BTC collateral, $70k strike,
    // $80k settlement. Intrinsic is $10,000, which at $80k/BTC is 0.125 BTC.
    assert!(covered_call::payout_for(ONE_BTC, 7_000_000, 8_000_000) == 12_500_000, 0);
    // And the writer keeps 0.875 BTC, which at $80k is exactly the $70k strike.
    assert!(ONE_BTC - covered_call::deduction_for(ONE_BTC, 7_000_000, 8_000_000) == 87_500_000, 1);

    // At the money: nothing changes hands.
    assert!(covered_call::payout_for(ONE_BTC, 7_000_000, 7_000_000) == 0, 2);
    assert!(covered_call::deduction_for(ONE_BTC, 7_000_000, 7_000_000) == 0, 3);

    // One cent in the money. Intrinsic $0.01 at $70,000.01 per BTC is
    // 0.01/70000.01 BTC = 14.28 satoshis, floored to 14.
    assert!(covered_call::payout_for(ONE_BTC, 7_000_000, 7_000_001) == 14, 4);
    // Charged up, so 15.
    assert!(covered_call::deduction_for(ONE_BTC, 7_000_000, 7_000_001) == 15, 5);

    // Below the strike, in both directions of the guard.
    assert!(covered_call::payout_for(ONE_BTC, 7_000_000, 6_999_999) == 0, 6);
    assert!(covered_call::payout_for(ONE_BTC, 7_000_000, 1) == 0, 7);

    // A ten-fold move: intrinsic $630,000 of a $700,000 price is 0.9 BTC.
    assert!(covered_call::payout_for(ONE_BTC, 7_000_000, 70_000_000) == 90_000_000, 8);

    // Half a bitcoin, $70k -> $87.5k. Intrinsic $17,500 of $87,500 is 20%,
    // so 0.5 * 0.2 = 0.1 BTC.
    assert!(covered_call::payout_for(50_000_000, 7_000_000, 8_750_000) == 10_000_000, 9);
}

#[test]
fun payout_does_not_overflow_at_full_supply() {
    // Every satoshi that will ever exist, against a six-figure move. The
    // intermediate product here is 2.1e15 * 1e8 = 2.1e23, which is 4 orders of
    // magnitude past u64. If the intermediates were not u128 this aborts.
    let all_of_bitcoin: u64 = 2_100_000_000_000_000;
    let settlement: u64 = 100_000_000; // $1,000,000.00
    let payout = covered_call::payout_for(all_of_bitcoin, 7_000_000, settlement);
    // Intrinsic is $930,000 of $1,000,000 = 93%.
    assert!(payout == 1_953_000_000_000_000, 0);
    assert!(payout < all_of_bitcoin, 1);

    let deduction = covered_call::deduction_for(all_of_bitcoin, 7_000_000, settlement);
    assert!(deduction >= payout, 2);
    assert!(deduction <= all_of_bitcoin, 3);
}

#[test]
fun deduction_is_never_below_payout() {
    // The property the solvency argument rests on, checked pointwise across a
    // spread of sizes and prices.
    let mut size = 1u64;
    while (size <= 1_000_000) {
        let mut settlement = 7_000_001u64;
        while (settlement <= 20_000_000) {
            let payout = covered_call::payout_for(size, STRIKE, settlement);
            let deduction = covered_call::deduction_for(size, STRIKE, settlement);
            assert!(deduction >= payout, 0);
            assert!(deduction - payout <= 1, 1);
            settlement = settlement + 1_337_113;
        };
        size = size * 7;
    };
}

#[test]
fun break_even_is_strike_plus_premium() {
    assert!(covered_call::break_even_usd(7_000_000, 120_000) == 7_120_000, 0);
}

// ── Writing ───────────────────────────────────────────────────────────────

#[test]
fun write_locks_exact_collateral_and_mints_one_for_one() {
    let mut scenario = setup(STRIKE, EXPIRY);
    write_as(&mut scenario, WRITER, ONE_BTC, T0);

    scenario.next_tx(WRITER);
    {
        let vault = scenario.take_shared<Vault<TEST_BTC>>();
        let series = scenario.take_shared<Series<TEST_BTC, TEST_CALL>>();
        let tokens = scenario.take_from_sender<Coin<TEST_CALL>>();
        let position = scenario.take_from_sender<WriterPosition<TEST_BTC, TEST_CALL>>();

        assert!(vault.total_balance() == ONE_BTC, 0);
        assert!(vault.obligations() == ONE_BTC, 1);
        assert!(vault.surplus() == 0, 2);
        assert!(vault.series_outstanding<TEST_BTC, TEST_CALL>() == ONE_BTC, 3);
        assert!(tokens.value() == ONE_BTC, 4);
        assert!(position.position_collateral() == ONE_BTC, 5);
        assert!(series.outstanding_supply() == ONE_BTC, 6);
        assert!(series.total_written() == ONE_BTC, 7);

        scenario.return_to_sender(tokens);
        scenario.return_to_sender(position);
        ts::return_shared(vault);
        ts::return_shared(series);
    };
    scenario.end();
}

#[test]
#[expected_failure(abort_code = covered_call::ESeriesExpired)]
fun cannot_write_after_expiry() {
    let mut scenario = setup(STRIKE, EXPIRY);
    write_as(&mut scenario, WRITER, ONE_BTC, EXPIRY);
    scenario.end();
}

#[test]
#[expected_failure(abort_code = covered_call::EZeroAmount)]
fun cannot_write_zero() {
    let mut scenario = setup(STRIKE, EXPIRY);
    write_as(&mut scenario, WRITER, 0, T0);
    scenario.end();
}

// ── Settlement guards ─────────────────────────────────────────────────────

#[test]
#[expected_failure(abort_code = covered_call::ENotExpired)]
fun cannot_settle_before_expiry() {
    let mut scenario = setup(STRIKE, EXPIRY);
    write_as(&mut scenario, WRITER, ONE_BTC, T0);
    settle_as(&mut scenario, RANDOM, 8_000_000, EXPIRY - 1);
    scenario.end();
}

#[test]
#[expected_failure(abort_code = covered_call::EAlreadySettled)]
fun cannot_settle_twice() {
    let mut scenario = setup(STRIKE, EXPIRY);
    write_as(&mut scenario, WRITER, ONE_BTC, T0);
    settle_as(&mut scenario, RANDOM, 8_000_000, EXPIRY + 1000);
    settle_as(&mut scenario, RANDOM, 9_000_000, EXPIRY + 2000);
    scenario.end();
}

#[test]
#[expected_failure(abort_code = oracle::EObservationBeforeExpiry)]
fun cannot_settle_from_a_pre_expiry_observation() {
    let mut scenario = setup(STRIKE, EXPIRY);
    write_as(&mut scenario, WRITER, ONE_BTC, T0);

    // Report before expiry, then try to settle after it. The observation is
    // the stale one, so settlement must refuse it.
    scenario.next_tx(ADMIN);
    {
        let oracle_cap = scenario.take_from_sender<OracleCap>();
        let mut feed = scenario.take_shared<PriceFeed>();
        let clock = clock_at(&mut scenario, EXPIRY - HOUR);
        oracle::report(&oracle_cap, &mut feed, 9_000_000, &clock);
        clock::destroy_for_testing(clock);
        ts::return_shared(feed);
        scenario.return_to_sender(oracle_cap);
    };

    scenario.next_tx(RANDOM);
    {
        let mut series = scenario.take_shared<Series<TEST_BTC, TEST_CALL>>();
        let feed = scenario.take_shared<PriceFeed>();
        let clock = clock_at(&mut scenario, EXPIRY + 1000);
        covered_call::settle_series(&mut series, &feed, &clock, scenario.ctx());
        clock::destroy_for_testing(clock);
        ts::return_shared(feed);
        ts::return_shared(series);
    };
    scenario.end();
}

#[test]
#[expected_failure(abort_code = oracle::EObservationTooLate)]
fun cannot_settle_from_an_observation_long_after_expiry() {
    let mut scenario = setup(STRIKE, EXPIRY);
    write_as(&mut scenario, WRITER, ONE_BTC, T0);
    // The feed's lag bound is 6 hours; this is a day late.
    settle_as(&mut scenario, RANDOM, 8_000_000, EXPIRY + 24 * HOUR);
    scenario.end();
}

#[test]
#[expected_failure(abort_code = covered_call::ENotSettled)]
fun cannot_exercise_before_settlement() {
    let mut scenario = setup(STRIKE, EXPIRY);
    write_as(&mut scenario, WRITER, ONE_BTC, T0);

    scenario.next_tx(WRITER);
    {
        let mut vault = scenario.take_shared<Vault<TEST_BTC>>();
        let mut series = scenario.take_shared<Series<TEST_BTC, TEST_CALL>>();
        let tokens = scenario.take_from_sender<Coin<TEST_CALL>>();
        let payout = covered_call::exercise(&mut vault, &mut series, tokens, scenario.ctx());
        payout.burn_for_testing();
        ts::return_shared(vault);
        ts::return_shared(series);
    };
    scenario.end();
}

#[test]
#[expected_failure(abort_code = covered_call::ENotSettled)]
fun cannot_reclaim_before_settlement() {
    let mut scenario = setup(STRIKE, EXPIRY);
    write_as(&mut scenario, WRITER, ONE_BTC, T0);

    scenario.next_tx(WRITER);
    {
        let mut vault = scenario.take_shared<Vault<TEST_BTC>>();
        let mut series = scenario.take_shared<Series<TEST_BTC, TEST_CALL>>();
        let position = scenario.take_from_sender<WriterPosition<TEST_BTC, TEST_CALL>>();
        let back = covered_call::reclaim_collateral(
            &mut vault,
            &mut series,
            position,
            scenario.ctx(),
        );
        back.burn_for_testing();
        ts::return_shared(vault);
        ts::return_shared(series);
    };
    scenario.end();
}

// ── Both settlement branches, end to end ──────────────────────────────────

#[test]
fun out_of_the_money_writer_reclaims_everything() {
    let mut scenario = setup(STRIKE, EXPIRY);
    write_as(&mut scenario, WRITER, ONE_BTC, T0);
    // Settled at $65,000 against a $70,000 strike.
    settle_as(&mut scenario, RANDOM, 6_500_000, EXPIRY + 1000);

    // The holder's exercise burns the tokens and returns nothing.
    scenario.next_tx(WRITER);
    {
        let mut vault = scenario.take_shared<Vault<TEST_BTC>>();
        let mut series = scenario.take_shared<Series<TEST_BTC, TEST_CALL>>();
        let tokens = scenario.take_from_sender<Coin<TEST_CALL>>();
        let payout = covered_call::exercise(&mut vault, &mut series, tokens, scenario.ctx());
        assert!(payout.value() == 0, 0);
        assert!(series.outstanding_supply() == 0, 1);
        payout.burn_for_testing();
        ts::return_shared(vault);
        ts::return_shared(series);
    };

    // And the writer takes back every satoshi.
    scenario.next_tx(WRITER);
    {
        let mut vault = scenario.take_shared<Vault<TEST_BTC>>();
        let mut series = scenario.take_shared<Series<TEST_BTC, TEST_CALL>>();
        let position = scenario.take_from_sender<WriterPosition<TEST_BTC, TEST_CALL>>();
        let back = covered_call::reclaim_collateral(
            &mut vault,
            &mut series,
            position,
            scenario.ctx(),
        );
        assert!(back.value() == ONE_BTC, 0);
        assert!(vault.total_balance() == 0, 1);
        assert!(vault.obligations() == 0, 2);
        back.burn_for_testing();
        ts::return_shared(vault);
        ts::return_shared(series);
    };
    scenario.end();
}

#[test]
fun in_the_money_pays_holder_and_writer_to_the_satoshi() {
    let mut scenario = setup(STRIKE, EXPIRY);
    write_as(&mut scenario, WRITER, ONE_BTC, T0);
    settle_as(&mut scenario, RANDOM, 8_000_000, EXPIRY + 1000);

    scenario.next_tx(WRITER);
    {
        let mut vault = scenario.take_shared<Vault<TEST_BTC>>();
        let mut series = scenario.take_shared<Series<TEST_BTC, TEST_CALL>>();
        let tokens = scenario.take_from_sender<Coin<TEST_CALL>>();
        let payout = covered_call::exercise(&mut vault, &mut series, tokens, scenario.ctx());
        // 0.125 hBTC, the hand calculation from the design doc.
        assert!(payout.value() == 12_500_000, 0);
        payout.burn_for_testing();
        ts::return_shared(vault);
        ts::return_shared(series);
    };

    scenario.next_tx(WRITER);
    {
        let mut vault = scenario.take_shared<Vault<TEST_BTC>>();
        let mut series = scenario.take_shared<Series<TEST_BTC, TEST_CALL>>();
        let position = scenario.take_from_sender<WriterPosition<TEST_BTC, TEST_CALL>>();
        let back = covered_call::reclaim_collateral(
            &mut vault,
            &mut series,
            position,
            scenario.ctx(),
        );
        // 0.875 hBTC, worth exactly the $70,000 strike at the $80,000
        // settlement price.
        assert!(back.value() == 87_500_000, 0);
        assert!(vault.obligations() == 0, 1);
        assert!(vault.total_balance() == 0, 2);
        back.burn_for_testing();
        ts::return_shared(vault);
        ts::return_shared(series);
    };
    scenario.end();
}

#[test]
fun partial_exercise_settles_correctly() {
    let mut scenario = setup(STRIKE, EXPIRY);
    write_as(&mut scenario, WRITER, ONE_BTC, T0);
    settle_as(&mut scenario, RANDOM, 8_000_000, EXPIRY + 1000);

    scenario.next_tx(WRITER);
    {
        let mut vault = scenario.take_shared<Vault<TEST_BTC>>();
        let mut series = scenario.take_shared<Series<TEST_BTC, TEST_CALL>>();
        let mut tokens = scenario.take_from_sender<Coin<TEST_CALL>>();

        // Exercise 0.4 hBTC of the 1.0 held.
        let part = tokens.split(40_000_000, scenario.ctx());
        let payout = covered_call::exercise(&mut vault, &mut series, part, scenario.ctx());
        assert!(payout.value() == 5_000_000, 0); // 0.4 * 0.125
        assert!(series.outstanding_supply() == 60_000_000, 1);

        // The rest still exercises, and the two halves sum to the whole.
        let payout2 = covered_call::exercise(&mut vault, &mut series, tokens, scenario.ctx());
        assert!(payout2.value() == 7_500_000, 2);
        assert!(payout.value() + payout2.value() == 12_500_000, 3);
        assert!(series.outstanding_supply() == 0, 4);

        payout.burn_for_testing();
        payout2.burn_for_testing();
        ts::return_shared(vault);
        ts::return_shared(series);
    };
    scenario.end();
}

#[test]
fun settlement_price_and_provenance_are_recorded() {
    let mut scenario = setup(STRIKE, EXPIRY);
    write_as(&mut scenario, WRITER, ONE_BTC, T0);
    settle_as(&mut scenario, RANDOM, 8_123_400, EXPIRY + 60_000);

    scenario.next_tx(RANDOM);
    {
        let series = scenario.take_shared<Series<TEST_BTC, TEST_CALL>>();
        assert!(series.is_settled(), 0);
        assert!(series.settlement_usd() == 8_123_400, 1);
        assert!(series.settlement_observed_at_ms() == EXPIRY + 60_000, 2);
        assert!(series.settlement_source() == b"test:hand-fed".to_string(), 3);
        ts::return_shared(series);
    };
    scenario.end();
}

// ── Solvency ──────────────────────────────────────────────────────────────

#[test]
fun solvency_survives_fragmented_writers() {
    // Twenty writers locking 1, 2, ... 20 satoshis — deliberately tiny, so
    // every position sits on a rounding boundary — against a settlement that
    // puts the option exactly 50% in the money ($10k strike, $20k settlement).
    // All the tokens then consolidate into one holder who exercises in a
    // single balance.
    //
    // This is the shape that breaks a naive implementation: fragmenting the
    // writer side while consolidating the holder side. If both roundings
    // floored, 215 satoshis would leave a vault holding 210.
    let strike = 1_000_000u64; // $10,000.00
    let settlement = 2_000_000u64; // $20,000.00
    let mut scenario = setup(strike, EXPIRY);

    let mut i = 1u64;
    while (i <= 20) {
        let who = address::from_u256((0x1000 + i) as u256);
        write_as(&mut scenario, who, i, T0);
        // Hand the tokens straight to the holder, keeping the position.
        scenario.next_tx(who);
        {
            let tokens = scenario.take_from_sender<Coin<TEST_CALL>>();
            transfer::public_transfer(tokens, HOLDER);
        };
        i = i + 1;
    };

    let total_collateral = 210u64; // 1 + 2 + ... + 20

    scenario.next_tx(ADMIN);
    {
        let vault = scenario.take_shared<Vault<TEST_BTC>>();
        assert!(vault.total_balance() == total_collateral, 0);
        assert!(vault.obligations() == total_collateral, 1);
        ts::return_shared(vault);
    };

    settle_as(&mut scenario, RANDOM, settlement, EXPIRY + 1000);

    // The holder consolidates all twenty balances and exercises once.
    let mut paid_out = 0u64;
    scenario.next_tx(HOLDER);
    {
        let mut vault = scenario.take_shared<Vault<TEST_BTC>>();
        let mut series = scenario.take_shared<Series<TEST_BTC, TEST_CALL>>();
        let mut all = scenario.take_from_sender<Coin<TEST_CALL>>();
        let mut n = 1u64;
        while (n < 20) {
            let next = scenario.take_from_sender<Coin<TEST_CALL>>();
            all.join(next);
            n = n + 1;
        };
        assert!(all.value() == total_collateral, 0);

        let payout = covered_call::exercise(&mut vault, &mut series, all, scenario.ctx());
        paid_out = paid_out + payout.value();
        // floor(210 * 0.5) = 105.
        assert!(paid_out == 105, 1);
        payout.burn_for_testing();
        ts::return_shared(vault);
        ts::return_shared(series);
    };

    // Every writer reclaims.
    let mut reclaimed = 0u64;
    let mut j = 1u64;
    while (j <= 20) {
        let who = address::from_u256((0x1000 + j) as u256);
        scenario.next_tx(who);
        {
            let mut vault = scenario.take_shared<Vault<TEST_BTC>>();
            let mut series = scenario.take_shared<Series<TEST_BTC, TEST_CALL>>();
            let position = scenario.take_from_sender<WriterPosition<TEST_BTC, TEST_CALL>>();
            let back = covered_call::reclaim_collateral(
                &mut vault,
                &mut series,
                position,
                scenario.ctx(),
            );
            reclaimed = reclaimed + back.value();
            back.burn_for_testing();
            ts::return_shared(vault);
            ts::return_shared(series);
        };
        j = j + 1;
    };

    // sum(ceil(j/2)) for j = 1..20 is 110, so reclaims total 100.
    assert!(reclaimed == 100, 2);
    // The whole point: 105 + 100 = 205, which fits inside 210.
    assert!(paid_out + reclaimed <= total_collateral, 3);
    assert!(paid_out + reclaimed == 205, 4);

    scenario.next_tx(ADMIN);
    {
        let vault = scenario.take_shared<Vault<TEST_BTC>>();
        // Five satoshis of rounding dust are left in the vault, and they stay
        // *booked* as an obligation even though the series is fully wound down
        // and nothing in the module can ever pay them out.
        //
        // That is the conservative direction and it is deliberate: the vault
        // claims to owe slightly more than it does, never slightly less, so
        // `funds >= obligations` holds with equality here rather than being
        // one satoshi short of it.
        assert!(vault.total_balance() == 5, 5);
        assert!(vault.obligations() == 5, 6);
        assert!(vault.surplus() == 0, 7);
        ts::return_shared(vault);
    };
    scenario.end();
}

#[test]
fun solvency_holds_across_a_spread_of_sizes_and_prices() {
    // A wider sweep than the fragmented case: uneven writers, a holder who
    // exercises part of the supply, and a settlement price that divides badly.
    let strike = 6_612_300u64;
    let settlement = 7_777_777u64;
    let mut scenario = setup(strike, EXPIRY);

    let sizes = vector[3u64, 999_999, 1, 40_000_001, 7, 123_456_789, 2, 55];
    let mut total = 0u64;
    let mut i = 0;
    while (i < sizes.length()) {
        let size = sizes[i];
        total = total + size;
        let who = address::from_u256((0x2000 + i) as u256);
        write_as(&mut scenario, who, size, T0);
        scenario.next_tx(who);
        {
            let tokens = scenario.take_from_sender<Coin<TEST_CALL>>();
            transfer::public_transfer(tokens, HOLDER);
        };
        i = i + 1;
    };

    settle_as(&mut scenario, RANDOM, settlement, EXPIRY + 1000);

    let mut paid_out = 0u64;
    scenario.next_tx(HOLDER);
    {
        let mut vault = scenario.take_shared<Vault<TEST_BTC>>();
        let mut series = scenario.take_shared<Series<TEST_BTC, TEST_CALL>>();
        let mut n = 0;
        while (n < sizes.length()) {
            let tokens = scenario.take_from_sender<Coin<TEST_CALL>>();
            let payout = covered_call::exercise(&mut vault, &mut series, tokens, scenario.ctx());
            paid_out = paid_out + payout.value();
            payout.burn_for_testing();
            n = n + 1;
        };
        ts::return_shared(vault);
        ts::return_shared(series);
    };

    let mut reclaimed = 0u64;
    let mut j = 0;
    while (j < sizes.length()) {
        let who = address::from_u256((0x2000 + j) as u256);
        scenario.next_tx(who);
        {
            let mut vault = scenario.take_shared<Vault<TEST_BTC>>();
            let mut series = scenario.take_shared<Series<TEST_BTC, TEST_CALL>>();
            let position = scenario.take_from_sender<WriterPosition<TEST_BTC, TEST_CALL>>();
            let back = covered_call::reclaim_collateral(
                &mut vault,
                &mut series,
                position,
                scenario.ctx(),
            );
            reclaimed = reclaimed + back.value();
            back.burn_for_testing();
            ts::return_shared(vault);
            ts::return_shared(series);
        };
        j = j + 1;
    };

    assert!(paid_out + reclaimed <= total, 0);

    scenario.next_tx(ADMIN);
    {
        let vault = scenario.take_shared<Vault<TEST_BTC>>();
        // Whatever rounding left behind is still in the vault and still booked
        // as owed. The invariant that matters is that the two agree — the pool
        // never holds less than it says it owes.
        assert!(vault.total_balance() == total - paid_out - reclaimed, 1);
        assert!(vault.obligations() == vault.total_balance(), 2);
        assert!(vault.surplus() == 0, 3);
        ts::return_shared(vault);
    };
    scenario.end();
}

// ── Vault isolation ───────────────────────────────────────────────────────

#[test]
fun series_accounting_is_isolated() {
    let mut scenario = setup(STRIKE, EXPIRY);

    // A second series on the same vault, with its own coin type.
    scenario.next_tx(ADMIN);
    {
        let admin = scenario.take_from_sender<AdminCap>();
        let mut vault = scenario.take_shared<Vault<TEST_BTC>>();
        let clock = clock_at(&mut scenario, T0);
        let treasury = coin::create_treasury_cap_for_testing<TEST_CALL_2>(scenario.ctx());
        covered_call::init_series<TEST_BTC, TEST_CALL_2>(
            &admin,
            &mut vault,
            treasury,
            b"sfCALL-T2",
            STRIKE,
            EXPIRY,
            &clock,
            scenario.ctx(),
        );
        clock::destroy_for_testing(clock);
        ts::return_shared(vault);
        scenario.return_to_sender(admin);
    };

    write_as(&mut scenario, WRITER, ONE_BTC, T0);

    scenario.next_tx(WRITER2);
    {
        let mut vault = scenario.take_shared<Vault<TEST_BTC>>();
        let mut series = scenario.take_shared<Series<TEST_BTC, TEST_CALL_2>>();
        let clock = clock_at(&mut scenario, T0);
        let collateral = coin::mint_for_testing<TEST_BTC>(50_000_000, scenario.ctx());
        let (tokens, position) = covered_call::write_call(
            &mut vault,
            &mut series,
            collateral,
            &clock,
            scenario.ctx(),
        );

        // Each series sees only its own collateral, and the vault owes the sum.
        assert!(vault.series_outstanding<TEST_BTC, TEST_CALL>() == ONE_BTC, 0);
        assert!(vault.series_outstanding<TEST_BTC, TEST_CALL_2>() == 50_000_000, 1);
        assert!(vault.obligations() == ONE_BTC + 50_000_000, 2);
        assert!(vault.total_balance() == ONE_BTC + 50_000_000, 3);

        transfer::public_transfer(tokens, WRITER2);
        transfer::public_transfer(position, WRITER2);
        clock::destroy_for_testing(clock);
        ts::return_shared(vault);
        ts::return_shared(series);
    };
    scenario.end();
}

#[test]
#[expected_failure(abort_code = vault::ESeriesAlreadyRegistered)]
fun cannot_register_the_same_series_twice() {
    let mut scenario = setup(STRIKE, EXPIRY);
    scenario.next_tx(ADMIN);
    {
        let admin = scenario.take_from_sender<AdminCap>();
        let mut vault = scenario.take_shared<Vault<TEST_BTC>>();
        let clock = clock_at(&mut scenario, T0);
        let treasury = coin::create_treasury_cap_for_testing<TEST_CALL>(scenario.ctx());
        covered_call::init_series<TEST_BTC, TEST_CALL>(
            &admin,
            &mut vault,
            treasury,
            b"sfCALL-T",
            STRIKE,
            EXPIRY,
            &clock,
            scenario.ctx(),
        );
        clock::destroy_for_testing(clock);
        ts::return_shared(vault);
        scenario.return_to_sender(admin);
    };
    scenario.end();
}

#[test]
#[expected_failure(abort_code = covered_call::EExpiryInPast)]
fun cannot_create_a_series_that_has_already_expired() {
    let mut scenario = ts::begin(ADMIN);
    {
        vault::init_for_testing(scenario.ctx());
    };
    scenario.next_tx(ADMIN);
    {
        let admin = scenario.take_from_sender<AdminCap>();
        vault::create<TEST_BTC>(&admin, scenario.ctx());
        scenario.return_to_sender(admin);
    };
    scenario.next_tx(ADMIN);
    {
        let admin = scenario.take_from_sender<AdminCap>();
        let mut vault = scenario.take_shared<Vault<TEST_BTC>>();
        let clock = clock_at(&mut scenario, T0);
        let treasury = coin::create_treasury_cap_for_testing<TEST_CALL>(scenario.ctx());
        covered_call::init_series<TEST_BTC, TEST_CALL>(
            &admin,
            &mut vault,
            treasury,
            b"sfCALL-T",
            STRIKE,
            T0 - 1,
            &clock,
            scenario.ctx(),
        );
        clock::destroy_for_testing(clock);
        ts::return_shared(vault);
        scenario.return_to_sender(admin);
    };
    scenario.end();
}

// ── A note on two properties that are enforced by types, not by tests ─────
//
// **`AdminCap` cannot move collateral.** There is no function in
// `satoshiflow::vault` that takes an `AdminCap` and returns a `Balance` or a
// `Coin`. The only two functions that touch `Vault.funds` are `deposit` and
// `release`, both `public(package)`. A test cannot demonstrate the absence of
// an entry point; the type system already does, and the check is `grep -n
// AdminCap sources/vault.move`.
//
// **A writer position cannot be reclaimed twice.** `reclaim_collateral` takes
// `WriterPosition` by value and deletes its `UID`. A second call has no object
// to pass. This is stronger than an abort, and equally not testable — the code
// that would test it does not compile.

// ── Re-arming ─────────────────────────────────────────────────────────────
//
// The three assertions in `rearm_series` are the entire safety argument for
// reusing a coin type: a series may only be re-armed once it has settled, once
// every token has been burned, and once every satoshi it owed has gone back.
// Each of those is pinned below, because a marker recycled while it still had
// obligations would point a new strike at collateral that belonged to the old
// one.

/// Take a series through a full out-of-the-money lifecycle: written, settled,
/// exercised to nothing, and fully reclaimed. That is the state `rearm_series`
/// is allowed to act on.
fun wind_down(scenario: &mut Scenario) {
    write_as(scenario, WRITER, ONE_BTC, T0);
    settle_as(scenario, RANDOM, 6_500_000, EXPIRY + 1000);

    scenario.next_tx(WRITER);
    {
        let mut vault = scenario.take_shared<Vault<TEST_BTC>>();
        let mut series = scenario.take_shared<Series<TEST_BTC, TEST_CALL>>();
        let tokens = scenario.take_from_sender<Coin<TEST_CALL>>();
        covered_call::exercise(&mut vault, &mut series, tokens, scenario.ctx()).burn_for_testing();
        let position = scenario.take_from_sender<WriterPosition<TEST_BTC, TEST_CALL>>();
        covered_call::reclaim_collateral(&mut vault, &mut series, position, scenario.ctx())
            .burn_for_testing();
        ts::return_shared(vault);
        ts::return_shared(series);
    };
}

/// A registry holding one entry for `TEST_CALL`, which is what `rearm` expects
/// to find when it goes to update the recorded strike and expiry.
fun registry_with_entry(scenario: &mut Scenario): registry::Registry {
    let mut reg = registry::create_for_testing(scenario.ctx());
    registry::record<TEST_CALL>(
        &mut reg,
        // The id is not read by `rearm`; only the coin type is matched on.
        object::id_from_address(address::from_u256(1)),
        b"sfCALL-T".to_string(),
        STRIKE,
        EXPIRY,
    );
    reg
}

#[test]
fun rearm_resets_a_wound_down_series() {
    let mut scenario = setup(STRIKE, EXPIRY);
    wind_down(&mut scenario);

    let new_strike = 8_000_000;
    let new_expiry = EXPIRY + 24 * HOUR;

    scenario.next_tx(ADMIN);
    {
        let admin = scenario.take_from_sender<AdminCap>();
        let mut series = scenario.take_shared<Series<TEST_BTC, TEST_CALL>>();
        let mut reg = registry_with_entry(&mut scenario);
        let clock = clock_at(&mut scenario, EXPIRY + 2000);

        covered_call::rearm_series(&admin, &mut reg, &mut series, new_strike, new_expiry, &clock);

        assert!(series.strike_usd() == new_strike, 0);
        assert!(series.expiry_ms() == new_expiry, 1);
        assert!(!series.is_settled(), 2);
        assert!(series.settlement_usd() == 0, 3);
        // Per-arm counters start clean, so the next arm's wind-down check is
        // about the next arm rather than about history.
        assert!(series.total_written() == 0, 4);
        assert!(series.total_reclaimed() == 0, 5);

        clock::destroy_for_testing(clock);
        registry::share_for_testing(reg);
        ts::return_shared(series);
        scenario.return_to_sender(admin);
    };

    // And the re-armed series is writable again, against the new strike.
    write_as(&mut scenario, WRITER2, ONE_BTC, EXPIRY + 3000);
    scenario.next_tx(WRITER2);
    {
        let series = scenario.take_shared<Series<TEST_BTC, TEST_CALL>>();
        assert!(series.total_written() == ONE_BTC, 6);
        assert!(series.outstanding_supply() == ONE_BTC, 7);
        ts::return_shared(series);
    };
    scenario.end();
}

#[test]
#[expected_failure(abort_code = covered_call::ENotSettled)]
fun cannot_rearm_before_settlement() {
    let mut scenario = setup(STRIKE, EXPIRY);
    write_as(&mut scenario, WRITER, ONE_BTC, T0);

    scenario.next_tx(ADMIN);
    {
        let admin = scenario.take_from_sender<AdminCap>();
        let mut series = scenario.take_shared<Series<TEST_BTC, TEST_CALL>>();
        let mut reg = registry_with_entry(&mut scenario);
        let clock = clock_at(&mut scenario, EXPIRY + 2000);
        covered_call::rearm_series(&admin, &mut reg, &mut series, 8_000_000, EXPIRY + HOUR, &clock);
        clock::destroy_for_testing(clock);
        registry::share_for_testing(reg);
        ts::return_shared(series);
        scenario.return_to_sender(admin);
    };
    scenario.end();
}

#[test]
#[expected_failure(abort_code = covered_call::ESupplyOutstanding)]
fun cannot_rearm_while_tokens_are_outstanding() {
    let mut scenario = setup(STRIKE, EXPIRY);
    write_as(&mut scenario, WRITER, ONE_BTC, T0);
    // Settled, but the holder never exercised — the tokens still exist and
    // still have a claim on collateral under the old strike.
    settle_as(&mut scenario, RANDOM, 6_500_000, EXPIRY + 1000);

    scenario.next_tx(ADMIN);
    {
        let admin = scenario.take_from_sender<AdminCap>();
        let mut series = scenario.take_shared<Series<TEST_BTC, TEST_CALL>>();
        let mut reg = registry_with_entry(&mut scenario);
        let clock = clock_at(&mut scenario, EXPIRY + 2000);
        covered_call::rearm_series(&admin, &mut reg, &mut series, 8_000_000, EXPIRY + HOUR, &clock);
        clock::destroy_for_testing(clock);
        registry::share_for_testing(reg);
        ts::return_shared(series);
        scenario.return_to_sender(admin);
    };
    scenario.end();
}

#[test]
#[expected_failure(abort_code = covered_call::ECollateralOutstanding)]
fun cannot_rearm_while_collateral_is_unreclaimed() {
    let mut scenario = setup(STRIKE, EXPIRY);
    write_as(&mut scenario, WRITER, ONE_BTC, T0);
    settle_as(&mut scenario, RANDOM, 6_500_000, EXPIRY + 1000);

    // Tokens burned, so supply is clear — but the writer has not taken their
    // collateral back yet, so the vault still owes against this series.
    scenario.next_tx(WRITER);
    {
        let mut vault = scenario.take_shared<Vault<TEST_BTC>>();
        let mut series = scenario.take_shared<Series<TEST_BTC, TEST_CALL>>();
        let tokens = scenario.take_from_sender<Coin<TEST_CALL>>();
        covered_call::exercise(&mut vault, &mut series, tokens, scenario.ctx()).burn_for_testing();
        ts::return_shared(vault);
        ts::return_shared(series);
    };

    scenario.next_tx(ADMIN);
    {
        let admin = scenario.take_from_sender<AdminCap>();
        let mut series = scenario.take_shared<Series<TEST_BTC, TEST_CALL>>();
        let mut reg = registry_with_entry(&mut scenario);
        let clock = clock_at(&mut scenario, EXPIRY + 2000);
        covered_call::rearm_series(&admin, &mut reg, &mut series, 8_000_000, EXPIRY + HOUR, &clock);
        clock::destroy_for_testing(clock);
        registry::share_for_testing(reg);
        ts::return_shared(series);
        scenario.return_to_sender(admin);
    };
    scenario.end();
}
