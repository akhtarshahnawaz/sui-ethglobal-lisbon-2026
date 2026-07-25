# Testing guide

## Automated

```bash
pnpm test        # unit tests
pnpm typecheck   # tsc --noEmit
pnpm build       # production build
```

29 unit tests covering the two places where a silent bug produces a plausible wrong number:

- **`src/lib/format.test.ts`** — bigint satoshi round-trips at 0, 1 sat, the 546 dust floor,
  1 BTC and 21M BTC; every malformed-input path; rejection of >8 decimal places.
- **`src/lib/bitcoin/address.test.ts`** — taproot and native SegWit acceptance, mainnet /
  regtest / legacy rejection, corrupted bech32 checksum, paste whitespace.

## Read-only testnet probe

```bash
node scripts/spike-hashi.mjs [suiAddress]
```

Signs nothing, needs no key. Prints every governance parameter, derives a deposit address and
checks it is deterministic, exercises both transaction builders, and reports guardian status.
Run this first if anything seems wrong — it isolates SDK/network problems from app problems.

## Quickstart (macOS)

Testing comes in tiers. Most of the app is reachable before you have any Bitcoin at all, so
work outward rather than waiting on the slowest dependency.

### Tier 0 — no setup

```bash
pnpm dev     # http://localhost:3000
```

Protocol status is live testnet data with no wallet connected. Layout, tooltips, responsive
behaviour, and the degraded states are all testable here.

### Tier 1 — Sui wallet only, ~5 minutes

1. Install **Slush** (formerly Sui Wallet) from the Chrome Web Store.
2. Switch it to **Testnet**.
3. Fund gas at https://faucet.sui.io/ (~0.1 SUI is plenty for both flows).
4. Connect in the app.

Unlocks: deposit address derivation + QR, the determinism check, every withdrawal validation
path, all disabled-button tooltips, and the gas warning. Roughly half the script below.

### Tier 2 — a real deposit

**You do not need a Bitcoin wallet for this.** Public faucets send to any address you give
them, so paste the app's deposit address straight into the faucet.

1. Copy the deposit address from the app.
2. Paste it at https://signetfaucet.com (alternate: https://alt.signetfaucet.com). A single
   claim is ~0.001 BTC, comfortably over the 30,000 sat protocol minimum.
3. It appears under "Detected transactions" within ~20s, unconfirmed.
4. Press **Record deposit** immediately — do not wait for confirmations. The committee counts
   them itself, so recording early only starts the clock sooner.

> ### Two traps
>
> **Do not use Mutinynet.** It is the fast-block signet most developers reach for, and it is a
> *different chain*. Hashi's `bitcoinChainId` decodes to
> `00000008819873e925422c1ff0f99f7cc9bbb232af63a077a480a3633bee1ef6` — the **standard signet**
> genesis hash. Verify with the snippet in `scripts/spike-hashi.mjs` output. Mutinynet coins
> sent to a deposit address are gone.
>
> **Signet block times are not 10 minutes in practice.** Measured 2026-07-25, the last five
> gaps were 26 / 30 / 10 / 30 / 4.6 minutes — averaging ~20. So six confirmations is closer to
> **two hours** than one, and a full deposit runs ~2h10m including the post-approval delay.
> Start a deposit first and test everything else while it confirms.

### Tier 3 — withdrawal

Needs hBTC (so Tier 2 must land first) plus a signet address you control.

Install **Sparrow** from https://sparrowwallet.com/download/ — the Homebrew cask API was
erroring at the time of writing.

> **Sparrow has no network switcher in its UI.** The network is set only at launch, which is
> the single most common way to waste twenty minutes here:
>
> ```bash
> /Applications/Sparrow.app/Contents/MacOS/Sparrow -n signet
> ```
>
> Two consequences:
> - Sparrow keeps a **separate home per network** (`~/.sparrow/signet/`), so wallets created on
>   mainnet will not appear. That is correct, not data loss.
> - Server settings are per-network too. If it fails to connect, set
>   **Preferences → Server → Public Server**. A default `serverType: BITCOIN_CORE` pointing at
>   `127.0.0.1:8332` will silently do nothing unless you are running a local node.

Then *File → New Wallet* → *New or Imported Software Wallet* → *New* → save the seed →
*Apply*. The **Receive** tab gives you a `tb1…` address.

**Verify the network before using the address:** it must resolve on
`https://mempool.space/signet/address/<addr>`. Signet and testnet3 share the `tb1` prefix, so
an address from the wrong network passes every check in the app and the coins never arrive.

Alternatively, Bitcoin Core is scriptable but has to sync first:

```bash
brew install bitcoin
bitcoind -signet -daemon -prune=550
bitcoin-cli -signet -rpcwait createwallet satoshiflow
bitcoin-cli -signet getnewaddress "" bech32m
bitcoin-cli -signet getbalance          # verify receipt later
```

You do not strictly need a wallet at all: withdrawing to any watchable signet address and
confirming the payout on mempool.space exercises the whole bridge. It just does not prove you
can spend the result.

The cancellation cooldown is 60 minutes. Splitting the balance across two withdrawals lets you
test cancellation on one while letting the other complete.

### Notes

- Deposits below **30,000 sats** are rejected on-chain.
- Faucets are outside our control and do go down. Once you have coins, keep a reserve and
  never spend the last UTXO — ideally hold 3+ separate UTXOs so back-to-back tests do not wait
  on change confirmations.
- Signet and testnet3 both use `tb1` addresses. A testnet3 wallet looks correct and the coins
  never arrive. Confirm your wallet says *signet*.

## Manual test script

### Deposit

| # | Step | Expected |
|---|---|---|
| 1 | Connect wallet on `/` | Header shows address and hBTC balance |
| 2 | Read the deposit panel | Minimum (0.0003 BTC) and confirmation count (6) shown *above* the address |
| 3 | Scan the QR with a signet wallet | Address populates correctly |
| 4 | Copy the address | Clipboard holds the **full** address, not the truncated form |
| 5 | Reload the page | Same deposit address — derivation is deterministic |
| 6 | Send ≥30,000 sats to it | Appears under "Detected transactions" within ~20s, unconfirmed |
| 7 | Watch the pill | Confirmation count increments and matches mempool.space |
| 8 | Press "Record deposit" | Wallet prompts; digest returned |
| 9 | Press it twice quickly | Exactly one transaction submitted |
| 10 | Watch the timeline | Recorded → Confirming → Approved → Safety window countdown → Minted |
| 11 | **Close the tab, reopen** | Timeline resumes at the correct step |
| 12 | Wait for the countdown to hit zero | hBTC balance updates without a manual refresh |
| 13 | Try to record the same UTXO again | Blocked client-side, no wallet prompt |

### Withdrawal

| # | Step | Expected |
|---|---|---|
| 1 | Switch to hBTC → BTC | Form renders with your balance on the Max button |
| 2 | Enter `0.000000001` | Rejected — 8 decimal places max |
| 3 | Enter more than your balance | Blocked, actual balance shown |
| 4 | Enter below 0.0003 | Blocked, actual minimum shown |
| 5 | Paste a `bc1…` address | "That is a Bitcoin mainnet address" |
| 6 | Paste a legacy `m…` address | Names the supported formats |
| 7 | Corrupt one character of a valid address | Rejected on checksum |
| 8 | Enter a valid `tb1q…` or `tb1p…` | Type label appears (Native SegWit / Taproot) |
| 9 | Check the fee breakdown | "You receive at least" is the emphasised figure |
| 10 | Withdraw near the minimum | Warning about how little is left after fees |
| 11 | Submit | Wallet prompts; hBTC balance decreases by exactly the amount |
| 12 | Watch the timeline | Requested → Approved → Processing → Signed → Confirmed |
| 13 | Check the Cancel button | Disabled, with a live countdown to the 60-minute mark |
| 14 | Hover the disabled Cancel | Tooltip names which condition is failing |
| 15 | After 60 min, cancel a pending withdrawal | Exact hBTC amount returned |
| 16 | On `Confirmed`, follow the Bitcoin txid | Resolves on mempool.space; **check the destination balance, not just the txid** |

### Degradation

| # | Step | Expected |
|---|---|---|
| 1 | Block `mempool.space` in devtools | Detection shows a designed error; Bitcoin unaffected, explained |
| 2 | Block the Sui fullnode | Protocol panel degrades, auto-retries |
| 3 | Disconnect the wallet mid-flow | Clean return to connect state, no stuck spinner |
| 4 | Reject a transaction in the wallet | Neutral styling, input preserved, retry works |
| 5 | Load with 0 SUI | Gas warning appears before any action is attempted |

### Design QA

- [ ] Every number is mono + tabular; nothing shifts horizontally as it updates
- [ ] Every loading state is a dimension-matched skeleton; no layout shift on data arrival
- [ ] Every empty state is designed and names the action that fills it
- [ ] Every disabled control has a tooltip explaining why
- [ ] Keyboard-only pass completes both flows
- [ ] 375px wide: nothing overflows, no truncated figures
- [ ] `prefers-reduced-motion` respected
- [ ] No console errors, no console warnings

## Recording results

Paste tx digests into `plan/STATUS.md` against the relevant sub-part. A sub-part is only
`✅ WORKING` once its steps have actually been executed and the evidence recorded — not when
the code looks right.
