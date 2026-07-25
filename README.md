# SatoshiFlow

**Bridge native Bitcoin to Sui. Then put it to work.**

Built at ETHGlobal Lisbon 2026.

---

## What this is

[Hashi](https://www.sui.io/hashi) — live on Sui testnet since 2026-07-22 — turns native Bitcoin
into `Coin<BTC>` on Sui. Real, programmable satoshis held by a validator committee under
threshold signatures, not an IOU on a custodian's balance sheet.

That creates an obvious gap the moment it ships: a user now has **hBTC** in their Sui wallet,
and nothing to do with it. Bridging is a means, never an end.

SatoshiFlow is the answer to that. Bridge in, then earn.

| Phase | What | Status |
|---|---|---|
| **1** | A professional-grade bridge over Hashi — deposit native BTC, receive hBTC, and back | **In progress** |
| **2** | Write covered calls against hBTC and sell the premium into a [DeepBook](https://docs.sui.io/onchain-finance/deepbook/) order book | **In progress** — built and tested locally, not yet published to testnet |

## Phase 1 — what works

- **Deposit** — derives your unique taproot address, watches Bitcoin signet and detects your
  transaction *before it confirms*, pre-flights every UTXO against the protocol, and tracks the
  full lifecycle through to mint with a live countdown.
- **Withdraw** — validated signet address entry, a full fee breakdown with **net received** as
  the headline figure, live payout tracking, and a cancel path gated on all three of the
  protocol's on-chain preconditions.
- **Protocol transparency** — live governance parameters and the guardian's withdrawal
  capacity meter, read straight from chain.
- **Resumable** — a deposit takes ~70 minutes, so in-flight operations persist and the app
  picks the thread back up when you return.

## Phase 2 — what works

- **Fully collateralised covered calls** — a Move package that locks hBTC one satoshi per unit
  of exposure and mints a real `Coin<T>` option token, cash-settled at expiry out of the
  collateral. 22 Move tests, including a solvency test over twenty fragmented writers.
- **A real order book for the premium** — the option token trades against DBUSDC on DeepBook.
  Writers place asks, the book discovers the price. Nothing here invents a premium.
- **Permissionless settlement** — `settle_series` takes no capability. The price comes from a
  shared feed with freshness bounds enforced on chain, so the caller has nothing to influence.
- **Honest pricing** — Black–Scholes as an advisory reference with the volatility assumption on
  screen as a slider, plus implied volatility read back off the book.

Not published yet: with the `NEXT_PUBLIC_SATOSHIFLOW_*` variables unset, the Earn page renders
an explicit not-deployed state and the bridge is unaffected. See
[docs/covered-calls.md](docs/covered-calls.md) §10 for the deploy sequence.

## Networks

| | |
|---|---|
| Sui | **testnet** |
| Bitcoin | **signet** |

Hashi has no mainnet deployment, and this app has no network switcher on purpose. Test funds
only — never send mainnet BTC to a deposit address generated here.

## Running locally

```bash
pnpm install
cp .env.example .env.local
pnpm dev
```

You will need a Sui wallet on testnet with gas ([faucet](https://faucet.sui.io/)), and a
**signet** Bitcoin wallet with coins to exercise the deposit flow. Note that Hashi's deposit
minimum is 30,000 sats.

```bash
pnpm check                        # typecheck + tests + build
node scripts/spike-hashi.mjs      # read-only testnet probe, signs nothing
sui move test --path move/satoshiflow   # the covered-call correctness core
```

## Documentation

| | |
|---|---|
| [docs/architecture.md](docs/architecture.md) | Stack, the two-client split, conventions |
| [docs/sui-stack-usage.md](docs/sui-stack-usage.md) | Every Sui primitive used, and why it is load-bearing |
| [docs/bridge-flow.md](docs/bridge-flow.md) | Both lifecycles, measured protocol parameters, error states |
| [docs/testing.md](docs/testing.md) | Reproducible test script |
| [docs/covered-calls.md](docs/covered-calls.md) | The options product: settlement maths, state machine, DeepBook integration, liquidity disclosure |

## Stack

Next.js 16 · React 19 · TypeScript strict · Tailwind v4 · TanStack Query ·
`@mysten/hashi` · `@mysten/deepbook-v3` · `@mysten/dapp-kit` · `@mysten/sui` · Move 2024
