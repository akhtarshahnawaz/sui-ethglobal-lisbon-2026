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

## Prerequisites for manual testing

### 1. Sui testnet wallet

Any Sui wallet, set to **testnet**. Fund with gas from https://faucet.sui.io/. You need
roughly 0.1 SUI to comfortably run through both flows.

### 2. Bitcoin signet wallet

Hashi testnet settles on **Bitcoin signet** — not mainnet, not testnet3.

- **Sparrow Wallet** in signet mode is the easiest option, or `bitcoind -signet`.
- Fund from a public signet faucet (e.g. `signetfaucet.com`).
- **Get this on day one.** Faucets are outside our control and go down. Target at least
  0.05 signet BTC spread across 3+ separate UTXOs so multiple test deposits do not have to
  wait on change confirmations.
- Deposits below **30,000 sats** are rejected by the protocol, so each test deposit needs to
  clear that.

> Signet and testnet3 both use `tb1` addresses. A testnet3 wallet will look correct and the
> coins will never arrive. Confirm your wallet says *signet*.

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
