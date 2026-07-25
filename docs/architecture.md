# Architecture

## Stack

Next.js 16 (App Router) · React 19 · TypeScript strict · Tailwind v4 · TanStack Query ·
`@mysten/hashi` · `@mysten/dapp-kit` · `@mysten/sui`

## The two-client split

This is the least obvious decision in the codebase, so it goes first.

`@mysten/dapp-kit`'s `SuiClientProvider` is typed to `SuiJsonRpcClient`. The Hashi SDK is an
extension of `SuiGrpcClient` applied through `$extend`. **These cannot be the same instance.**

Rather than fight it, responsibilities are split:

```
@mysten/dapp-kit          src/lib/sui/client.ts
─────────────────         ─────────────────────
wallet discovery          every chain read
connection state          every transaction we build
account selection         Hashi protocol state
signing                   submission
```

Signing crosses the boundary through the `execute` callback that
`useSignAndExecuteTransaction` accepts:

```ts
useSignAndExecuteTransaction({
  execute: async ({ bytes, signature }) => {
    const result = await suiClient.core.executeTransaction({
      transaction: fromBase64(bytes),
      signatures: [signature],
    });
    if (result.$kind !== 'Transaction') throw new Error(/* … */);
    return result.Transaction;
  },
});
```

dapp-kit gets the signature from the wallet; we submit it. One submission path, one source of
truth for effects and events — which matters because we parse events out of the response.

## Layout

```
src/
  app/
    page.tsx                  Bridge (deposit + withdraw)
    portfolio/page.tsx        Balance + history
    api/btc/[...path]/        mempool.space signet proxy
    providers.tsx             dapp-kit + TanStack Query
  components/
    ui/                       Amount, Button, primitives, ErrorNotice
    bridge/                   deposit, withdraw, lifecycle, protocol status
    portfolio/                history table
    layout/                   nav, network banner
  hooks/
    use-hashi.ts              every Hashi read, as a query
    use-deposit-watcher.ts    Bitcoin-side detection + UTXO pre-flight
  lib/
    config.ts                 the only place a chain ID is written down
    format.ts                 the only place a number becomes a string
    errors.ts                 the only path an error takes to the screen
    tracked.ts                localStorage for in-flight operations
    bitcoin/                  mempool client, address validation
    sui/                      client, execute bridge
```

## Conventions

### Money

Amounts are `bigint` base units end to end. hBTC has 8 decimals, so its base unit is the
satoshi, and the Hashi SDK speaks satoshis everywhere.

- No floating-point arithmetic on money, anywhere.
- `lib/format.ts` is the only conversion boundary.
- `<Amount>` is the only component that renders a monetary figure.
- `parseHbtc` rejects more than 8 decimal places rather than truncating.

### Naming

The Sui-side asset is **hBTC**; the Bitcoin-side asset is **BTC**. They are never used
interchangeably in code or copy. Bitcoin orange (`--color-btc`) is reserved for Bitcoin-side
elements so the two halves of the bridge are distinguishable at a glance.

### Errors

Three tiers, and every error lands in exactly one (`lib/errors.ts`):

| Tier | Meaning | Presentation |
|---|---|---|
| `preflight` | Checkable before signing | Inline on the field; button already disabled |
| `signing` | User rejected, wallet gone | Neutral styling — they did that on purpose |
| `onchain` | Transaction aborted | Digest + copy-diagnostics |
| `network` | RPC/GraphQL/mempool unreachable | Degraded state, auto-retry |

Most errors should be `preflight`. We never let a user sign a transaction we can predict will
fail.

### Polling

Every poller pauses on `document.hidden`, backs off on failure, and stops entirely at a
terminal state. Deposit and withdrawal status queries stop polling once `confirmed`/`expired`
and `Confirmed`/`cancelled` respectively.

### In-flight persistence

A deposit takes roughly 70 minutes. `lib/tracked.ts` persists in-flight operations to
localStorage keyed by Sui address, and the bridge page rehydrates on mount.

On-chain state is the truth. This exists to bridge the window where a deposit exists on
Bitcoin but has not yet been recorded on Sui, during which `transactionHistory` knows nothing
about it.

## The Bitcoin proxy

`/api/btc/[...path]` proxies mempool.space's signet API. Two reasons:

1. CORS and rate limits are outside our control, and a bridge that silently stops noticing
   deposits because a third party throttled the user's IP fails badly.
2. The SDK's `client.hashi.bitcoin.*` helpers need a Bitcoin Core JSON-RPC endpoint, which a
   browser cannot reach.

Upstream paths are allowlisted by shape so the route cannot be used as an open proxy.

## Known constraints

- **Pre-1.0 SDK.** `@mysten/hashi` is pinned to `0.6.0` exactly. Its README warns the API may
  change without notice, and the shipped 0.6.0 already differs from the published README in
  several places (notably `tx.requestWithdrawal` takes a witness program `Uint8Array`, not an
  address string).
- **Testnet only.** Hashi has no mainnet deployment; `hashi()` throws if pointed there. The
  app has no network switcher on purpose.
- **Guardian availability.** The guardian endpoint has been intermittent, returning HTTP 464
  at times. The capacity meter is an isolated query with retries disabled so it degrades to a
  single line of text rather than stalling the protocol panel.
