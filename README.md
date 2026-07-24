# SatoshiFlow

**Bridge native Bitcoin to Sui. Then put it to work.**

Built at ETHGlobal Lisbon 2026.

---

## What this is

[Hashi](https://www.sui.io/hashi) turns native Bitcoin into `Coin<BTC>` on Sui — real, programmable
satoshis rather than an IOU on a custodian's balance sheet. That creates an obvious gap the moment it
ships: a user now has **hBTC** sitting in their Sui wallet, and nothing to do with it.

SatoshiFlow is the answer to that. Bridge in, then earn.

- **Phase 1 — the bridge.** A professional-grade interface over Hashi: deposit native BTC, watch it
  confirm, receive hBTC. Burn hBTC, receive native BTC back.
- **Phase 2 — covered calls.** Write fully-collateralised call options against your hBTC and sell the
  premium into a [DeepBook](https://docs.sui.io/onchain-finance/deepbook/) order book.

## Status

Phase 1 in progress. See [`docs/`](docs/) for architecture and testing guides.

## Networks

| | |
|---|---|
| Sui | **testnet** |
| Bitcoin | **signet** |

Hashi has no mainnet deployment. Test funds only — never send real BTC to a deposit address generated
by this app.

## Running locally

```bash
pnpm install
cp .env.example .env.local
pnpm dev
```

You will need a Sui wallet on testnet with some gas ([faucet](https://faucet.sui.io/)), and a Bitcoin
signet wallet with signet coins to exercise the deposit flow.

## Stack

Next.js · TypeScript · Tailwind · `@mysten/hashi` · `@mysten/dapp-kit` · `@mysten/sui`
