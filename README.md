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
| **2** | Write covered calls against hBTC and sell the premium into a [DeepBook](https://docs.sui.io/onchain-finance/deepbook/) order book | Planned |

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
pnpm check                    # typecheck + tests + build
node scripts/spike-hashi.mjs  # read-only testnet probe, signs nothing
```

## Documentation

| | |
|---|---|
| [docs/architecture.md](docs/architecture.md) | Stack, the two-client split, conventions |
| [docs/sui-stack-usage.md](docs/sui-stack-usage.md) | Every Sui primitive used, and why it is load-bearing |
| [docs/bridge-flow.md](docs/bridge-flow.md) | Both lifecycles, measured protocol parameters, error states |
| [docs/testing.md](docs/testing.md) | Reproducible test script |

## Stack

Next.js 16 · React 19 · TypeScript strict · Tailwind v4 · TanStack Query ·
`@mysten/hashi` · `@mysten/dapp-kit` · `@mysten/sui`
