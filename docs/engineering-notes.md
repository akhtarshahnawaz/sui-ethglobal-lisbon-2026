# Engineering notes

Everything worth keeping that does not belong in the README: the decisions that are not
obvious from reading the code, the constraints that cost time to discover, and the traps that
will cost it again.

The README covers what SatoshiFlow is, how the two halves work, and how to deploy it. This
covers *why it is built the way it is*.

---

## 1. The two-client split

The least obvious decision in the codebase.

`@mysten/dapp-kit`'s `SuiClientProvider` is typed to `SuiJsonRpcClient`. The Hashi SDK is an
extension of `SuiGrpcClient` applied through `$extend`. **These cannot be the same instance.**
Rather than fight it, responsibilities are split:

```
@mysten/dapp-kit          src/lib/sui/client.ts
─────────────────         ─────────────────────
wallet discovery          every chain read
connection state          every transaction we build
account selection         Hashi and SatoshiFlow protocol state
signing                   submission
```

### JSON-RPC is gone on testnet

As of `sui-node 1.76.0`, `https://fullnode.testnet.sui.io:443` returns **HTTP 404** for
JSON-RPC. Verify with:

```bash
curl -i -X POST https://fullnode.testnet.sui.io:443 \
  -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"suix_getAllBalances","params":["0x1"]}'
```

That makes dapp-kit's `useSuiClientQuery` unusable — it resolves to nothing, forever, with no
error surfaced. A single SUI-balance query written that way spun a skeleton indefinitely and
silently disabled the low-gas warning for the whole app.

**Never read chain state through dapp-kit.** Every read goes through `suiClient` (gRPC).
dapp-kit is for wallet connection and signing only.

**This includes building a transaction.** A `Transaction` is not inert — serializing it runs
resolution plugins that hit the network. `requestWithdrawal` uses `tx.balance()`, which looks
up the sender's hBTC to source a `Balance<BTC>`; handing dapp-kit an unserialized `Transaction`
sent that lookup to JSON-RPC and threw `Unexpected status code: 404` at the moment of signing.
`useExecuteTransaction` therefore sets the sender, calls `toJSON({ client: suiClient })`, and
passes the resulting **string** to the wallet, so nothing is left to resolve. Deposits never
tripped this — they are pure Move calls with no coin input.

### Gas, and why we choose it ourselves

Submitting the signed bytes ourselves means the wallet never observes the result, and
dapp-kit 1.1.9 does not call `reportTransactionEffects`. Left alone, the wallet signs the next
transaction against a gas coin version that no longer exists, and the node rejects it:

```
object 0x… version 0x38d73d7a is unavailable for consumption, current version: 0x38d73ea4
```

This only ever appears on the *second* transaction of a session, which is what makes it
confusing. Choosing the coin ourselves fixes it, but only if the version is right — and a read
issued immediately after the previous transaction can still return the spent one, because
execution returning is not the same as the fullnode having indexed it. So the next version is
carried forward from the previous transaction's **effects**, which are authoritative the
moment they exist.

The same read-after-write gap made freshly written positions invisible until a manual refresh:
callers invalidate their queries as soon as `execute` resolves, and those refetches were racing
the indexer. `execute` now waits, bounded, until the node can answer for the digest.

---

## 2. Money, errors, and polling

### Money

Amounts are `bigint` base units end to end. hBTC has 8 decimals, so the base unit is the
satoshi, and both the Hashi SDK and our contracts speak satoshis.

- No floating-point arithmetic on money, anywhere.
- `lib/format.ts` is the only conversion boundary.
- `<Amount>` is the only component that renders a monetary figure.
- `parseHbtc` rejects more than 8 decimal places rather than truncating.

USD prices are 2-dp fixed-point integers on chain: `$67,412.00` is `6_741_200`.

### hBTC is an address balance, not coin objects

Hashi registers hBTC through `coin_registry::new_currency`, so a holder's balance is recorded
**directly against their address** rather than held as discrete `Coin<T>` objects.

| Asset | `coinBalance` | `addressBalance` |
|---|---|---|
| SUI | full | 0 |
| hBTC | 0 | full |

`view.balance(...).coinObjectCount` is therefore legitimately **0** for a holder with a
non-zero balance. It also shapes the withdrawal PTB, which resolves to
`0x2::balance::redeem_funds` rather than merging coin objects — the only thing that could work
when there are none.

This is also why the option tokens deliberately use the *classic* `coin::create_currency` path
rather than the registry path: they are traded far more often than held, and DeepBook's
`depositIntoManager` wants a `Coin<T>` to hand over.

### Errors

Four tiers, and every error lands in exactly one (`lib/errors.ts`):

| Tier | Meaning | Presentation |
|---|---|---|
| `preflight` | Checkable before signing | Inline on the field; button already disabled |
| `signing` | User rejected, wallet gone | Neutral styling — they did that on purpose |
| `onchain` | Transaction aborted | Digest + copy-diagnostics |
| `network` | RPC or mempool unreachable | Degraded state, auto-retry |

Most errors should be `preflight`. We never let a user sign a transaction we can predict will
fail.

### Polling and persistence

Every poller pauses on `document.hidden`, backs off on failure, and stops at a terminal state.

A deposit takes roughly 70 minutes, so `lib/tracked.ts` persists in-flight operations to
localStorage keyed by Sui address and the bridge page rehydrates on mount. On-chain state is
the truth; this only bridges the window where a deposit exists on Bitcoin but has not yet been
recorded on Sui, during which `transactionHistory` knows nothing about it.

### The Bitcoin proxy

`/api/btc/[...path]` proxies mempool.space's signet API, for two reasons: CORS and rate limits
are outside our control, and a bridge that silently stops noticing deposits because a third
party throttled the user's IP fails badly. Upstream paths are allowlisted by shape so the
route cannot be used as an open proxy.

---

## 3. Which Sui primitives do real work

### Hashi — the asset itself

Hashi is not a component of SatoshiFlow, it **is** the asset. Remove it and there is no
product.

| What we call | Where | Why it is load-bearing |
|---|---|---|
| `generateDepositAddress` | Deposit panel | Derives the user's unique P2TR address from their Sui address. The entire on-ramp. |
| `tx.deposit` | Deposit submission | Records Bitcoin UTXOs on Sui. One `utxo_id`/`utxo`/`deposit` triple per output, atomically. |
| `tx.requestWithdrawal` | Withdrawal form | Burns hBTC, queues a committee payout. |
| `tx.cancelWithdrawal` | Withdrawal progress | Returns locked hBTC before the committee commits. |
| `view.all` | Protocol status | Every governance parameter in one internally-consistent round-trip. |
| `view.findUsedUtxos` | Deposit pre-flight | Blocks double-spend client-side instead of aborting on-chain. |
| `view.depositStatus` / `withdrawalStatus` | Lifecycle timelines | Drives every step transition and the mint countdown. |
| `view.withdrawalFees` | Fee breakdown | Worst-case network fee, protocol minimum, gas estimate. |
| `guardian.limiterStatus` | Capacity meter | The withdrawal rate limiter's token bucket. |
| `bitcoinAddressToWitnessProgram` | Address validation | The same codec the SDK runs before signing, so validation cannot disagree with reality. |

**The unsigned-transaction path.** The SDK's documented methods (`client.hashi.deposit(...)`)
take a `Signer` and sign internally, which is unusable where the key lives in a wallet
extension. We use `client.hashi.tx.*` exclusively, which returns an unsigned `Transaction`.

### DeepBook — four separate uses

1. **Permissionless pool creation** for our own coin types, with tick/lot/minimum sizes derived
   from the premium's expected magnitude rather than guessed.
2. **The order book as the pricing mechanism.** Black–Scholes pre-fills an ask;
   `impliedVolatility` reads the book backwards to say what volatility the market is pricing.
3. **As a DEX**, swapping faucet SUI into the 500 DEEP a pool costs. There is no DEEP faucet,
   and this is the single fact that de-risks the integration. ~4.5 SUI at current rates.
4. **As an oracle cross-check**, corroborating Pyth's BTC/USD before any settlement price is
   written.

Plus `BalanceManager` as a first-class onboarding step, which is DeepBook's steepest UX cliff.

Worth recording: **DeepBook's testnet `DBTC` is its own synthetic asset, unrelated to Hashi.**
There is no hBTC pool by default; creating the market is our job.

### What we deliberately did not integrate

Walrus, Seal and zkLogin are all in the brief and none are here. The brief says depth beats
breadth and warns against "a superficial add-on bolted on to qualify". Storing a JSON blob on
Walrus to claim a third primitive would be exactly that.

---

## 4. Settlement arithmetic, worked

`C = 1.0 hBTC`, `K = $70,000`, `S = $80,000`.

- Intrinsic is `$10,000`, which at `$80,000` per BTC is `0.125 hBTC`.
- Holder receives **0.125 hBTC** — which is `$10,000`, i.e. `S − K`. ✓
- Writer reclaims **0.875 hBTC** — which is `$70,000` at the settlement price, i.e. exactly the
  strike. ✓ Plus the premium taken up front.

Asserted to the satoshi in `payout_matches_hand_calculation`.

### Why the two roundings differ

Both round **towards the pool**: holders paid down, writers charged up.

Flooring both is unsound, and not subtly. Take `(S − K)/S = 0.5` with two writers who locked 1
satoshi each. Each deduction floors to 0, so both reclaim their satoshi — the entire 2 satoshis
of collateral. A holder who acquired both units into one balance exercises for
`floor(2 × 0.5) = 1`. Three satoshis leave a pool that held two.

Flooring is subadditive, so fragmenting the writer side while consolidating the holder side
drains the vault by exactly that gap. Charging writers the ceiling closes it:

```
Σ ceil(Cⱼ·r)  ≥  ceil(ΣCⱼ·r)  ≥  floor(C·r)  ≥  Σ floor(uᵢ·r)
```

The cost is at most one satoshi per writer position, and it stays in the vault as surplus.
`vault::surplus` is the running total and only ever goes up.

### Strikes are placed in standard deviations

`spot · exp(k·σ√T)`, not a fixed percentage. A fixed offset is tenor-blind, and that is fatal
for short series: 5% out of the money is a routine week for Bitcoin and a **nine-sigma hour**.
At 50% vol a 5%-OTM call expiring in an hour prices at $0.0000000 — so the demo series, whose
entire job is to be written and settled while someone watches, had nothing anyone would pay
for. One sigma is ~0.5% at an hour, ~2.7% at a day, ~7% at a week.

---

## 5. Testing

```bash
pnpm check                          # typecheck + unit tests + production build
sui move test --path move/satoshiflow
```

The Move suite covers the vault's solvency invariant across a spread of sizes and prices,
fragmented writers against consolidated holders, both settlement branches to the satoshi, and
the three preconditions on re-arming a series. The TypeScript suite pins the same settlement
arithmetic independently, because the UI must show a payout before the transaction exists — a
divergence fails a test rather than shorting a user.

### Read-only testnet probe

```bash
node scripts/spike-hashi.mjs [suiAddress]
```

Signs nothing, needs no key. Run it first if anything seems wrong: it isolates SDK and network
problems from app problems.

### Getting signet BTC

You do not need a Bitcoin wallet. Public faucets send to any address, so paste the app's
deposit address straight into https://signetfaucet.com (alternate:
https://alt.signetfaucet.com). A claim is ~0.001 BTC, comfortably over the 30,000 sat minimum.

Press **Record deposit** immediately — do not wait for confirmations. The committee counts them
itself, so recording early only starts the clock sooner.

### Traps that cost real time

> **Do not use Mutinynet.** It is the fast-block signet most developers reach for, and it is a
> *different chain*. Hashi's `bitcoinChainId` decodes to the **standard signet** genesis hash
> `00000008819873e925422c1ff0f99f7cc9bbb232af63a077a480a3633bee1ef6`. Mutinynet coins sent to a
> deposit address are gone.

> **Signet and testnet3 share the `tb1` prefix.** An address from the wrong network passes every
> validation check in the app and the coins never arrive. No validator can catch this. Confirm
> the address resolves on `https://mempool.space/signet/address/<addr>`.

> **Signet block times are not 10 minutes in practice.** Measured 2026-07-25, the last five gaps
> were 26 / 30 / 10 / 30 / 4.6 minutes — averaging ~20. Six confirmations is closer to **two
> hours** than one. Start a deposit first and test everything else while it confirms.

> **Sparrow has no network switcher in its UI.** The network is set only at launch:
> ```bash
> /Applications/Sparrow.app/Contents/MacOS/Sparrow -n signet
> ```
> It keeps a separate home per network (`~/.sparrow/signet/`), so wallets created on mainnet
> will not appear — that is correct, not data loss. If it fails to connect, set
> **Preferences → Server → Public Server**.

Keep a reserve of signet coins and never spend the last UTXO — ideally hold three or more so
back-to-back tests do not wait on change confirmations.

---

## 6. Known constraints

- **Pre-1.0 SDK.** `@mysten/hashi` is pinned to `0.6.0` exactly. Its README warns the API may
  change without notice, and the shipped 0.6.0 already differs from the published README in
  places — notably `tx.requestWithdrawal` takes a witness program `Uint8Array`, not an address
  string.
- **Testnet only.** Hashi has no mainnet deployment; `hashi()` throws if pointed there. There
  is no network switcher, on purpose.
- **Guardian availability.** The guardian endpoint has been intermittent, returning HTTP 464 at
  times. The capacity meter is an isolated query with retries disabled, so it degrades to a
  line of text rather than stalling the protocol panel.
- **The price reporter is a trusted role.** Stated plainly in `oracle.move` and in the UI.
  Replacing it with a direct Pyth `PriceInfoObject` read is a change to one function and
  touches no settlement logic.
- **`deployment.<network>.json` is a recovery file, not config.** Every script that prints
  ids also writes them there, because printing alone proved unrecoverable: a shared object
  cannot be looked up by type, testnet fullnodes serve neither JSON-RPC nor GraphQL, and gRPC
  has no event query, so ids lost with a closed terminal are gone while the objects stay live
  forever. It is gitignored, and a republish resets it rather than merging — a file mixing two
  deployments is worse than none, because a reader cannot tell which half is live.
- **`registry::retired` is reserved.** Re-arming resets a series in place rather than releasing
  its marker, so nothing sets the flag today.
