# SatoshiFlow

Earn income on native Bitcoin, on Sui, without selling it and without handing it to a
custodian.

SatoshiFlow does two things. It bridges native BTC to Sui through **Hashi**, where it becomes
hBTC backed by a threshold-signature validator committee rather than a company. It then lets
you sell **covered calls** against that hBTC: the vault locks your collateral one-for-one and
mints a tradeable option token — a real `Coin<T>`, not a row in a database — which you sell on
a **DeepBook** order book for the premium, paid today.

At expiry the series settles at a single price recorded on chain, with its source recorded
beside it. If Bitcoin closed at or below the strike, the option is worthless and you reclaim
every satoshi. If it closed above, the option's intrinsic value is paid out of your collateral
to whoever holds the token, and you keep the remainder plus the premium you already banked.

That is the payoff of a covered call on any options desk. The differences here are that the
collateral is native Bitcoin, the option is a coin an order book can price, and every leg of it
is an object you can inspect.

- **Network** — Sui testnet, Bitcoin signet
- **Contracts** — `move/satoshiflow`
- **App** — Next.js, in `src/`
- **Operator scripts** — `scripts/`

---

## 1. Bridging: native BTC ↔ hBTC

### How it works

Hashi is a decentralised collateralisation primitive, not a custodian. Bitcoin sent to the
bridge is held by a validator committee under threshold signatures, and hBTC is minted on Sui
against it one-for-one. SatoshiFlow never touches the Bitcoin: it derives your deposit address,
watches the mempool, records the deposit on Sui, and reads committee state back.

Your deposit address is **derived from your Sui address**, so the committee knows who to mint to
without any off-chain database mapping one to the other.

Live protocol parameters, read from the Hashi governance object:

| Parameter | Value | What it means |
|---|---|---|
| Deposit minimum | 30,000 sats | Smaller deposits are rejected on-chain |
| Withdrawal minimum | 30,000 sats | |
| Confirmations | 6 blocks | Signet targets ~10 min per block |
| Post-approval delay | 10 minutes | Safety window before minting |
| Cancellation cooldown | 60 minutes | Before a withdrawal may be cancelled |
| Worst-case network fee | 29,454 sats | Maximum deducted from a withdrawal |

Two consequences worth internalising. **A deposit takes roughly 70 minutes** — six signet
confirmations plus the post-approval delay — which is the security model, not latency the app
can shorten; the UI is therefore built around resumable, persisted progress rather than a form
you wait in front of. And **a minimum withdrawal nets almost nothing**: the worst-case fee sits
just under the minimum, so withdrawing exactly 30,000 sats yields 546 — the Bitcoin dust relay
floor. The withdrawal form emphasises *net received*, not the amount entered.

### Deposit: BTC → hBTC

```mermaid
sequenceDiagram
    participant U as User
    participant A as SatoshiFlow
    participant M as mempool.space
    participant S as Sui testnet
    participant C as Hashi committee

    U->>A: connect wallet
    A->>S: generateDepositAddress(suiAddress)
    A-->>U: taproot address + QR
    U->>M: send signet BTC
    loop every 20s
        A->>M: GET /address/{addr}/utxo
        A->>S: view.findUsedUtxos(candidates)
    end
    A-->>U: detected, N/6 confirmations
    U->>A: Record deposit
    A->>S: tx.deposit() → wallet signature
    loop every 15s
        A->>S: view.depositStatus(digest)
    end
    C->>S: approve after 6 confirmations
    Note over A,S: + 10 minute safety window
    C->>S: mint hBTC to recipient
    A-->>U: hBTC in wallet
```

**Detection precedes confirmation.** The watcher shows the transaction while it is still
unconfirmed, so progress appears within ~20 seconds of broadcasting rather than after an hour of
silence.

**Recording does not require confirmations.** The committee counts them itself, so the deposit
is recorded immediately. Waiting would add an hour of dead time for nothing.

**Byte order.** `txid` is passed in display order — what mempool.space and `bitcoin-cli` show —
and the SDK reverses it internally. Pre-reversing leaves the committee searching for a
transaction that does not exist, and the deposit silently never confirms.

### Withdrawal: hBTC → BTC

```mermaid
stateDiagram-v2
    [*] --> Requested: tx.requestWithdrawal (burns hBTC)
    Requested --> Approved: committee approves
    Approved --> Processing: building Bitcoin tx
    Processing --> Signed: MPC threshold signature
    Signed --> Confirmed: broadcast, btcTxid available
    Confirmed --> [*]
    Requested --> cancelled: cancelWithdrawal
    Approved --> cancelled: cancelWithdrawal
```

Withdrawal burns hBTC up front. Cancellation is possible from `Requested` and `Approved` only,
after the cooldown, and the button is live only when the transaction would actually succeed.

---

## 2. Covered calls

### The idea

You hold Bitcoin and you do not think it closes above some price by Friday. You sell someone the
right to buy it at that price. They pay you a premium today. If you are right, the option
expires worthless and you keep both the Bitcoin and the premium. If you are wrong, you give up
the upside above the strike — which you had already decided you did not expect.

A **series** is one such contract: one strike, one expiry. Everyone trading it trades the same
fungible instrument, which is what lets an order book price it.

```
       WRITER                        MARKET                      HOLDER
  ┌──────────────┐              ┌──────────────┐            ┌──────────────┐
  │ 1.0 hBTC     │──write_call─▶│ DeepBook     │─── buys ──▶│ option coin  │
  │              │              │ sfCALL/      │            │              │
  │ gets         │◀── premium ──│ DBUSDC       │            │              │
  │ WriterPosition│             └──────────────┘            └──────────────┘
  └──────────────┘                                                  │
         │                    ── expiry ──                          │
         ▼                                                          ▼
   reclaim_collateral                                          exercise
   C − ceil(C·(S−K)/S)                                    floor(u·(S−K)/S)
```

Collateral leaves the vault through those two paths and no others, and both are pure arithmetic
over one settlement price.

### Design decisions

| Decision | Why |
|---|---|
| Fully collateralised, 1 satoshi per unit of exposure | No margin engine, no liquidations, and no oracle needed for *solvency* — only for settlement. It is also what "covered call" literally means. |
| Pooled vault, not per-writer matching | Payout per token is deterministic, so pro-rata assignment falls out of the arithmetic. No assignment lottery. |
| Cash-settled in hBTC | Physical settlement needs the holder to source DBUSDC at expiry and a delivery-failure path. Cash settlement is a transfer that cannot fail. |
| European — exercise only at expiry | American exercise means handling early assignment against a live order book. |
| Strike and expiry as object fields | So they can be set against the live spot price at creation, rather than guessed while writing code. |

### The contracts

| Module | Responsibility |
|---|---|
| `vault.move` | Pooled collateral. Tracks locked/released per series and asserts solvency on every movement. `deposit` and `release` are `public(package)` — that is the entire surface. |
| `covered_call.move` | The product: `create_series`, `write_call`, `settle_series`, `exercise`, `reclaim_collateral`, `rearm_series`. |
| `oracle.move` | The settlement price feed, and the freshness bounds around it. |
| `registry.move` | Which series exist, and their DeepBook pools. |
| `markers.move` | 32 marker types and one currency mint each. |
| `events.move` | Everything a settlement can be audited from. |

### Settlement arithmetic

With `u` units of option token, `C` a writer's collateral, `K` the strike and `S` the settlement
price:

```
S ≤ K    the option expires worthless.
         Holder receives 0. Writer reclaims C.

S > K    holder payout  =  floor( u · (S − K) / S )
         writer charged =  ceil ( C · (S − K) / S )
```

**The two roundings differ on purpose, and this is the part worth reading.** Both round *towards
the pool*. Flooring both would be unsound: with `(S−K)/S = 0.5` and two writers who locked 1 unit
each, each deduction floors to 0 so both reclaim everything, while a holder consolidating both
units exercises for `floor(2 × 0.5) = 1`. Three units leave a pool that held two. Flooring is
subadditive, so a fragmented writer base against a consolidated holder drains the vault by
exactly that gap. Charging writers the ceiling closes it, at a cost of at most one satoshi per
position, which stays in the vault as surplus. There is a test that fails if anyone ever
"simplifies" the two to match.

### Why series creation works the way it does

A tradeable option must be a `Coin<T>`, and `T` must be a type that exists in published
bytecode — Move cannot synthesise a type at runtime, and neither can a programmable transaction.
So something must be declared ahead of time.

It used to be worse. `coin::create_currency` requires a one-time witness, a witness must be a
module's `init` witness, and so **every new series needed its own module and a package publish**.
`coin_registry::new_currency` takes no witness and can be called any time after publish, which
collapses that into 32 plain struct declarations in one module.

Sui's verifier still rejects `new_currency<T>` unless `T` is declared in the calling module
(error `E02010`), so `markers.move` carries one generated mint function per marker. The
`TreasuryCap` it returns goes straight into `create_series` in the same transaction, so it never
exists between transactions and can never be held by an address — minting option tokens still
requires locking collateral first.

**32 is a ceiling on concurrent series, not total ones.** Once a series has settled, burned all
its supply and returned every satoshi it owed, `rearm_series` resets it in place with a new
strike and expiry. It keeps its object id, and it keeps its coin type — and therefore the
DeepBook pool that cost 500 DEEP to create. Those three preconditions are the whole safety
argument for reusing a coin type, and each has a test that fails without it: a holder who still
owns a token makes `total_supply() > 0`, which blocks the re-arm outright.

### How DeepBook is used

Four distinct ways, which is unusual — most integrations use one.

1. **Permissionless pool creation** for our own coin types. Tick, lot and minimum sizes are
   derived from the premium's expected magnitude rather than guessed.
2. **The order book as the pricing mechanism.** The premium is whatever your ask fills at.
   Black–Scholes only pre-fills the number; `impliedVolatility` then reads the book *backwards*
   to say what volatility the market is pricing.
3. **As a DEX**, to swap faucet SUI into the 500 DEEP a pool costs. There is no DEEP faucet, and
   this is the single fact that de-risks the whole integration.
4. **As an oracle cross-check.** The `DBTC/DBUSDC` mid must corroborate Pyth's BTC/USD before any
   settlement price is written, or the reporter refuses to publish.

Plus `BalanceManager` handled as a first-class onboarding step — create, deposit, withdraw —
which is DeepBook's steepest UX cliff.

### On the oracle, honestly

Settlement is permissionless: once a series expires, anyone may call `settle_series`. That is
only safe because the price is not something the caller supplies — it comes from the feed.

On testnet that feed is pushed by **our own reporter**, which reads Pyth's BTC/USD and
cross-checks the DeepBook mid. The `OracleCap` authorising a push is therefore a trusted role,
and we would rather say so than dress a single reporter up as an oracle network. What the
contract *does* enforce is that a settlement observation was taken at or after expiry and no
later than `max_settlement_lag_ms` after it, and that the price is recorded with its provenance —
so a settlement is auditable from one event forever. Replacing the reporter with a direct read of
a Pyth `PriceInfoObject` is a change to one function in `oracle.move` and touches no settlement
logic.

---

## 3. Configuration and deployment

### Prerequisites

- Node 20+, `pnpm`, and the `sui` CLI
- A funded Sui testnet address ([faucet](https://faucet.sui.io/))
- Signet BTC, for the bridge half

Never reuse a key across networks: a Sui keypair is not network-scoped, so the same key controls
the same address on mainnet.

### Deploy

```bash
pnpm install
cp .env.example .env.local
```

Export the operator key without putting it on screen or in shell history:

```bash
read -rs SUI_SECRET_KEY && export SUI_SECRET_KEY
```

Publish the package and create the vault, price feed and registry:

```bash
node scripts/publish.mjs --sui-path /path/to/sui
```

Paste the printed ids into `.env.local`. They are also written to
`deployment.<network>.json`, which is gitignored — the scripts print *and* persist, because a
deployment that exists only in a terminal scroll buffer is not recoverable.

Start the price feed. Strikes are placed against it and nothing can settle without it:

```bash
node scripts/report-price.mjs --watch --every 60
```

Create a series, either from the Earn page as the admin address, or:

```bash
node scripts/create-series.mjs --minutes 5
```

Then run the app:

```bash
pnpm dev
```

### Environment

| Variable | Set by | Purpose |
|---|---|---|
| `NEXT_PUBLIC_SATOSHIFLOW_PACKAGE` | `publish.mjs` | The Move package |
| `NEXT_PUBLIC_SATOSHIFLOW_VAULT` | `publish.mjs` | Shared collateral vault |
| `NEXT_PUBLIC_SATOSHIFLOW_PRICE_FEED` | `publish.mjs` | Settlement price feed |
| `NEXT_PUBLIC_SATOSHIFLOW_REGISTRY` | `publish.mjs` | The live series set |
| `NEXT_PUBLIC_SATOSHIFLOW_ADMIN_CAP` | `publish.mjs` | Referenced when creating a series from the UI |
| `NEXT_PUBLIC_ADMIN_ADDRESS` | `publish.mjs` | Whether to render the create-series form |
| `SATOSHIFLOW_ADMIN_CAP` | `publish.mjs` | Same cap, for the scripts |
| `SATOSHIFLOW_ORACLE_CAP` | `publish.mjs` | Authorises price reports |
| `SUI_SECRET_KEY` | you | Operator key. Scripts only; never in the bundle |

Series and pool ids are **not** environment variables. They live in the registry, which is the
point of it.

`NEXT_PUBLIC_ADMIN_ADDRESS` only decides whether the create-series form renders. The `AdminCap`
is what authorises on chain and lives in one account, so this is a courtesy to strangers, not a
security boundary.

### Scripts

| Script | When to use it |
|---|---|
| `publish.mjs` | Once per deployment. `--package 0x…` resumes if the publish landed but setup did not. |
| `report-price.mjs` | Continuously: `--watch --every 60`. `--price 72000` forces a **simulated** observation so settlement can be demonstrated at a price the market is not at; every forced report is labelled as such. |
| `create-series.mjs` | Create one series on demand. Attempts its DeepBook pool automatically if the account holds 500 DEEP, and explains what to run if not. `--no-pool` skips it. |
| `rearm-series.mjs` | Reuse a wound-down series: `--marker 01 --minutes 5`. Keeps the coin type and the pool. Checks the three preconditions itself so a refusal names which one failed. |
| `seed-deep.mjs` | Swap faucet SUI into DEEP and DBUSDC. ~4.5 SUI buys the 500 DEEP a pool costs. |
| `create-pool.mjs` | Create a pool by hand: `--marker 01`, or `--hbtc-spot`. Records the pool id in the registry itself. |
| `seed-orderbook.mjs` | Quote both sides from a second wallet, so a fill is real. There is no organic bid for a brand-new option token, and pretending otherwise would be the dishonest part. |
| `hashi-status.mjs` | Read live bridge parameters. |

The Earn page can create series without any of this; `create-series.mjs` exists because it also
creates the DeepBook pool in the same run, and because scripting a demo should not require a
browser and a wallet extension.

Every script reads `.env.local` and takes `SUI_SECRET_KEY` from the environment. The key is
accepted as bech32 `suiprivkey1…`, 32-byte hex, a base64 `sui.keystore` entry, or a mnemonic.

### Tests

```bash
pnpm check
```

Typecheck, unit tests, and a production build. The Move suite runs separately:

```bash
sui move test --path move/satoshiflow
```

The settlement arithmetic is pinned on both sides — in Move, and again in TypeScript, because the
UI must show a payout before the transaction exists. A divergence fails a test rather than
shorting a user.

---

## Further reading

| Document | Contents |
|---|---|
| [`docs/covered-calls.md`](docs/covered-calls.md) | The options product in full, including worked settlement examples |
| [`docs/bridge-flow.md`](docs/bridge-flow.md) | Deposit and withdrawal flows, protocol parameters |
| [`docs/architecture.md`](docs/architecture.md) | How the app is put together |
| [`docs/sui-stack-usage.md`](docs/sui-stack-usage.md) | What of the Sui stack is used, and where |
| [`docs/testing.md`](docs/testing.md) | What is tested and why |
