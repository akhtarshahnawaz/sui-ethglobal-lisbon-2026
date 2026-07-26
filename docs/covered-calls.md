# Covered calls on hBTC

You hold hBTC and you do not think Bitcoin closes above some price by Friday.
SatoshiFlow locks your hBTC as collateral and mints you a tradeable call option
token, which you sell on a DeepBook order book for DBUSDC — that is your
premium, paid today. At expiry, if BTC settled at or below the strike you take
your hBTC back and keep the premium. If it settled above, the option's intrinsic
value is paid out of your collateral to whoever holds the token, and you keep
the rest plus the premium.

That is the payoff of a covered call on any options desk. The differences here
are that the collateral is native Bitcoin bridged through Hashi, the option is a
real `Coin<T>` rather than a database row, and the premium was discovered by an
on-chain central limit order book.

---

## 1. The product in one diagram

```
       WRITER                        MARKET                      HOLDER
  ┌──────────────┐              ┌──────────────┐            ┌──────────────┐
  │ 1.0 hBTC     │──write_call─▶│ DeepBook     │─── buys ──▶│ 1.0 sfCALL-A │
  │              │              │ sfCALL-A/    │            │              │
  │ gets         │◀── premium ──│ DBUSDC       │            │              │
  │ WriterPosition│             └──────────────┘            └──────────────┘
  └──────────────┘                                                  │
         │                    ── expiry ──                          │
         │                                                          │
         ▼                                                          ▼
   reclaim_collateral                                          exercise
   C − ceil(C·(S−K)/S)                                    floor(u·(S−K)/S)
```

Collateral never leaves the vault except through those two paths, and both are
pure arithmetic over a settlement price recorded once, on chain.

---

## 2. Design decisions

| Decision | Why |
|---|---|
| **Fully collateralised, 1 satoshi locked per 1 unit of exposure** | No margin engine, no liquidations, and no oracle needed for *solvency* — only for settlement. It is also what "covered call" literally means. |
| **Pooled vault, not per-writer matching** | The payout per option token is deterministic, so pro-rata assignment falls out of the arithmetic. No assignment lottery. |
| **Cash-settled in hBTC, not physically settled in DBUSDC** | Physical settlement needs the holder to source DBUSDC at expiry and needs a delivery-failure path. Cash settlement is a transfer out of collateral that cannot fail. |
| **European — exercise only at expiry** | American exercise means handling early assignment against a live order book. |
| **A fixed set of series, declared at publish time** | Forced by Move. See §3. |
| **Strike and expiry are object fields, not module constants** | So they can be set against the live spot price at deploy time rather than guessed while writing code. |

---

## 3. Why there are exactly four series

For the premium to trade on DeepBook the option has to be a `Coin<T>`. In Move,
one coin type requires one module with its own one-time witness — so a series
cannot be created dynamically at runtime. It needs a package publish.

The package therefore ships four series modules:

| Series | Tenor | Purpose |
|---|---|---|
| `SF_CALL_A` | minutes | The live-settlement series. Timed to expire during a demo, because `Clock` cannot be fast-forwarded on testnet and settlement is the more interesting half of the product. |
| `SF_CALL_B` | 1 day | The realistic "sell a daily call". |
| `SF_CALL_C` | 1 day, further out of the money | Shows the strike/premium trade-off next to B. |
| `SF_CALL_D` | 7 days | Longer tenor, so time value is visible in the premium. |

### Strikes are placed in standard deviations, not percentages

`init-series.mjs` sets each strike at `spot · exp(k·σ√T)` rather than at a fixed
percentage above spot. A fixed offset is tenor-blind, and that breaks the short
series specifically: 5% out of the money is a routine week for Bitcoin and a
nine-sigma hour. At 50% vol a 5%-OTM call expiring in an hour prices at
$0.0000000 — so series A, whose entire job is to be written and settled while
someone watches, had nothing anyone would pay for. One sigma is ~0.5% at an
hour, ~2.7% at a day and ~7% at a week, which keeps a premium meaningful at
every tenor while preserving the comparisons: B and C share an expiry and
differ only in strike, B and D share a strike distance and differ only in time.

### Re-arming series A is a republish, not a script

The plan called for a `redeploy-series-a` script. It cannot exist. Each series'
`TreasuryCap` is consumed into its shared `Series` object at initialisation, and
the coin type can only ever be created once by its module's one-time witness. A
second `Series<BTC, SF_CALL_A>` is not constructible. Re-arming means running
`publish.mjs` and `init-series.mjs` again, which is why those are two commands
rather than one.

---

## 4. Settlement arithmetic

Let `u` be units of option token, `C` a writer's locked collateral in satoshis,
`K` the strike and `S` the settlement price — both USD as 2-dp fixed-point
integers, exactly as stored on chain.

```
S ≤ K    the option expires worthless.
         Holder receives 0. Writer reclaims C.

S > K    holder payout  =  floor( u · (S − K) / S )
         writer charged =  ceil ( C · (S − K) / S )
         writer reclaims C − that.
```

### Worked example

`C = 1.0 hBTC`, `K = $70,000`, `S = $80,000`.

- Intrinsic is `$10,000`, which at `$80,000` per BTC is `0.125 hBTC`.
- Holder receives **0.125 hBTC** — which is `$10,000`, i.e. `S − K`. ✓
- Writer reclaims **0.875 hBTC** — which is `$70,000` at the settlement price,
  i.e. exactly the strike. ✓ Plus the premium they were paid up front.

That is precisely the covered-call payoff, and the numbers are asserted to the
satoshi in `payout_matches_hand_calculation`.

### The two roundings differ, and that is the point

Both directions round **towards the pool**: holders are paid down, writers are
charged up.

Flooring both would be unsound, and not subtly. Take `(S − K)/S = 0.5` with two
writers who locked 1 satoshi each. Each writer's deduction floors to 0, so both
reclaim their full satoshi — the entire 2 satoshis of collateral. A holder who
acquired both units into one balance exercises for `floor(2 × 0.5) = 1`. Three
satoshis leave a pool that only ever held two.

Flooring is subadditive, so fragmenting the writer side while consolidating the
holder side drains the vault by exactly that gap. Charging writers the ceiling
closes it, because

```
Σ ceil(Cⱼ·r)  ≥  ceil(ΣCⱼ·r)  ≥  floor(C·r)  ≥  Σ floor(uᵢ·r)
```

The cost is at most one satoshi per writer position, and it stays in the vault.

`solvency_survives_fragmented_writers` is that exact scenario with twenty
writers: 210 satoshis in, 105 paid to the holder, 100 reclaimed by writers, 5
left behind. Under the naive flooring it would have been 215 out of 210.

### Where the dust ends up

The leftover satoshis stay in the vault **and stay booked as an obligation**,
even after the series is fully wound down and nothing in the module can pay them
out. The vault therefore claims to owe a few satoshis more than it can ever be
asked for. That is the conservative direction, and it is why the invariant

```
funds.value() ≥ obligations
```

normally holds with equality rather than with slack. `vault::surplus` reports
the slack, and it reading anything other than zero would mean collateral arrived
through a path that did not account for it — which is worth investigating, not
celebrating.

### Overflow

`C × (S − K)` overflows `u64` for realistic values — 21,000,000 BTC in satoshis
is 2.1e15, and a six-figure move in cents takes the product past 1e23. All
intermediates are `u128`. `payout_does_not_overflow_at_full_supply` asserts it
against every satoshi that will ever exist.

---

## 5. State machine

```
                    init_series (AdminCap)
                            │
                            ▼
      ┌──────────────────  LIVE  ──────────────────┐
      │  write_call  → Coin<T> + WriterPosition    │
      │  tokens trade freely on DeepBook           │
      └────────────────────┬───────────────────────┘
                           │  clock ≥ expiry_ms
                           ▼
                 AWAITING SETTLEMENT
             nothing can be claimed, by anyone
                           │
                           │  settle_series — permissionless
                           │  price from the shared feed
                           ▼
      ┌───────────────  SETTLED  ──────────────────┐
      │  exercise           → Coin<BTC> (may be 0) │
      │  reclaim_collateral → Coin<BTC>            │
      └────────────────────────────────────────────┘
```

Every transition is guarded and every guard has a test:

| Guard | Test |
|---|---|
| Cannot write after expiry | `cannot_write_after_expiry` |
| Cannot write zero | `cannot_write_zero` |
| Cannot settle before expiry | `cannot_settle_before_expiry` |
| Cannot settle twice | `cannot_settle_twice` |
| Cannot settle from a pre-expiry observation | `cannot_settle_from_a_pre_expiry_observation` |
| Cannot settle from a stale observation | `cannot_settle_from_an_observation_long_after_expiry` |
| Cannot exercise before settlement | `cannot_exercise_before_settlement` |
| Cannot reclaim before settlement | `cannot_reclaim_before_settlement` |
| Cannot register a series twice | `cannot_register_the_same_series_twice` |
| Cannot create an already-expired series | `cannot_create_a_series_that_has_already_expired` |

Two properties are enforced by types rather than by tests, because the code that
would test them does not compile:

- **`AdminCap` cannot move collateral.** No function in `satoshiflow::vault`
  takes an `AdminCap` and returns a `Balance` or a `Coin`. The only two
  functions that touch `Vault.funds` are `public(package)`.
- **A position cannot be reclaimed twice.** `reclaim_collateral` takes the
  `WriterPosition` by value and deletes its `UID`. A second call has no object
  to pass.

---

## 6. The oracle, stated plainly

Settlement is permissionless — `settle_series` takes no capability, and anyone
can pay the gas to settle an expired series. That is only safe because the
*price* is not something the caller supplies. It comes from a shared `PriceFeed`
object, and the contract enforces that the observation it uses was taken **at or
after** expiry and **no more than `max_settlement_lag_ms`** after it.

**The reporter is trusted, and we are not going to pretend otherwise.** On
testnet the observations are pushed by `scripts/report-price.mjs`, holding an
`OracleCap`, reading Pyth's BTC/USD Hermes feed and cross-checking it against
the DeepBook `DBTC/DBUSDC` mid before publishing. If the two disagree by more
than 5% the script refuses to publish rather than settling a series on a number
it cannot corroborate.

What the design buys is that swapping the reporter for a direct read of a Pyth
`PriceInfoObject` changes one function in `oracle.move` and touches no
settlement logic at all — the interface is already shaped as "an observation
with a price, a timestamp, and a named source". The source string is copied
verbatim into the `SeriesSettled` event, so a settlement stays auditable from
one event forever.

---

## 7. Where DeepBook does real work

1. **`sfCALL-X/DBUSDC` — the premium market.** Writers place asks, buyers place
   bids, the book discovers the premium. This is a CLOB being used as a CLOB,
   and it is the headline.
2. **`HBTC/DBUSDC` spot** — the first hBTC market on DeepBook. `DBTC` is
   DeepBook's own synthetic test BTC and is unrelated to Hashi, so no hBTC pool
   existed before this. Stretch goal; cut first if DEEP is short.
3. **Settlement cross-check** — the DeepBook `DBTC/DBUSDC` mid, compared against
   Pyth in the reporter.

Pool creation costs **500 DEEP** each, and there is no DEEP faucet. But
`DEEP_SUI` and `SUI_DBUSDC` pools exist, so DEEP and DBUSDC are both reachable
by swapping faucet SUI through DeepBook itself — which is what
`scripts/seed-deep.mjs` does, and which is the single fact that de-risks this
half of the phase.

### Two DeepBook details that will cost you hours if you miss them

- **`payWithDeep` defaults to `false` in this app.** DEEP-denominated fees are
  20% cheaper, but they require the user to hold DEEP, and "your order failed
  because you do not have a token you have never heard of" is not worth 20% of a
  fee on testnet.
- **Prices and quantities passed to the SDK are human units.** The SDK scales
  them internally using the coin scalars from the `CoinMap`. Passing pre-scaled
  integers places an order 10⁶ away from where it was meant to go, and it will
  rest there happily.

---

## 8. Liquidity: seeded, and said out loud

There are no organic option buyers on Sui testnet. `scripts/seed-orderbook.mjs`
posts a two-sided book from a second wallet, centred on Black–Scholes fair value
at the series' live time-to-expiry so the quotes stay sensible as the option
decays.

This is stated in the app itself, on the premium market panel, not only here.
Every judge knows testnet has no flow; the only version of this that costs
credibility is the one that pretends otherwise. **The matching, the fills, the
collateral and the settlement are real. The counterparty is us.**

---

## 9. Pricing is advisory

`src/lib/pricing/black-scholes.ts` computes a fair-value reference premium and
delta from spot, strike, time to expiry and an implied-vol input that is shown
on screen as an adjustable slider rather than hidden as a constant.

It is a reference, not a quote, and the UI says so. The premium a writer
receives is whatever the book fills their ask at. The more interesting direction
is the inverse: `impliedVolatility` reads the book's mid back into an annualised
volatility, which turns "the best bid is $1,240" into "the book is pricing 58%
vol" — a claim a reader can actually evaluate.

Tested against the canonical Hull value (S=K=100, T=1, σ=0.2, r=0.05 → 10.4506),
against a closed form derived by hand for the zero-rate at-the-money case, by
put-call parity across a 240-point sweep, and against the no-arbitrage bounds.
Degenerate inputs — expiry, zero vol, zero spot, deep ITM and OTM — return
finite numbers rather than `NaN`, because a pricer that puts `NaN` into a form
field is how a demo dies.

---

## 10. Reproducing this end to end

```bash
# 0. One funded testnet wallet for the operator, one for the market maker.
sui client faucet

# 1. Publish, and stand up the vault and the price feed.
#    read -rs keeps the key off the screen and out of shell history. Any of
#    suiprivkey1…, 32-byte hex, a base64 sui.keystore entry, or a mnemonic.
read -rs SUI_SECRET_KEY && export SUI_SECRET_KEY
node scripts/publish.mjs --sui-path /path/to/sui
#    → paste the three NEXT_PUBLIC_ ids and the two caps into .env.local

# 2. Initialise the four series against the live price.
#    --a-minutes decides when the demo series expires.
node scripts/init-series.mjs --spot 68450 --a-minutes 60
#    → paste the four series ids into .env.local

# 3. Start reporting prices. Nothing can settle without an observation.
node scripts/report-price.mjs --watch --every 60

# 4. Acquire DEEP and DBUSDC by swapping faucet SUI through DeepBook.
node scripts/seed-deep.mjs --sui 60

# 5. Create the premium market for the demo series.
node scripts/create-pool.mjs --series A
#    → paste NEXT_PUBLIC_POOL_SERIES_A into .env.local

# 6. From the SECOND wallet, seed a two-sided book.
SUI_SECRET_KEY=<wallet 2> node scripts/seed-orderbook.mjs --series A

# 7. In the app: Earn → pick series A → write a call → place an ask →
#    watch it fill → wait for expiry → Settle → Exercise / Reclaim.
```

Move tests:

```bash
sui move test --path move/satoshiflow
```

App tests:

```bash
pnpm test
```

---

## 11. Known state

See `plan/STATUS.md` for the authoritative status of every sub-part. The short
version at the time of writing: the Move package compiles and all 22 tests pass,
the TypeScript layer typechecks and its 59 tests pass, and **nothing has been
published to testnet yet** — every id in `.env.local` is empty, so the Earn page
renders its not-deployed state. Everything from §10 step 1 onwards is written
but has never been run against a chain.
