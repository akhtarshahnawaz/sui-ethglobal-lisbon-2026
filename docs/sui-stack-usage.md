# How SatoshiFlow uses the Sui stack

The brief asks for Sui-native primitives doing real work rather than a superficial
integration. This document is the specific answer: what we call, why, and what would break
without it.

## Hashi — the asset itself

Hashi is not a component of SatoshiFlow. It **is** the asset. Every balance in this app is a
`Coin<BTC>` minted by the Hashi validator committee against native Bitcoin held under
threshold signatures. Remove Hashi and there is no product.

| What we call | Where | Why it is load-bearing |
|---|---|---|
| `generateDepositAddress` | Deposit panel | Derives the user's unique P2TR address from their Sui address. This is the entire on-ramp. |
| `tx.deposit` | Deposit submission | Builds the PTB that records Bitcoin UTXOs on Sui. Emits one `utxo_id` / `utxo` / `deposit` triple per output, all in a single atomic transaction. |
| `tx.requestWithdrawal` | Withdrawal form | Burns hBTC and queues a committee payout to a real Bitcoin address. |
| `tx.cancelWithdrawal` | Withdrawal progress | Returns locked hBTC before the committee commits. |
| `view.all` | Protocol status | One round-trip for every governance parameter, internally consistent. |
| `view.findUsedUtxos` | Deposit pre-flight | Blocks double-spend submission client-side instead of letting it abort on-chain. |
| `view.depositStatus` / `withdrawalStatus` | Lifecycle timelines | Drives every step transition and the mint countdown. |
| `view.balance` | Header, portfolio | hBTC balance and coin object count. |
| `view.withdrawalFees` | Fee breakdown | Worst-case network fee, protocol minimum, gas estimate. |
| `view.transactionHistory` | Portfolio | Unified deposit/withdrawal history. |
| `guardian.limiterStatus` | Capacity meter | The withdrawal rate limiter's token bucket. |
| `bitcoinAddressToWitnessProgram` | Address validation | The same codec the SDK uses before signing, so validation cannot disagree with reality. |
| `witnessProgramToAddress` | History, progress | Renders stored witness programs back to readable addresses. |

### The unsigned-transaction path

The SDK's documented methods (`client.hashi.deposit(...)`) take a `Signer` and sign
internally. That is unusable in a browser dApp where the key lives in a wallet extension.

SatoshiFlow uses `client.hashi.tx.*` exclusively, which returns an unsigned `Transaction`.
Signing is delegated to the wallet through dapp-kit, and the signed bytes are submitted
through our own client. See [architecture.md](architecture.md) for why that split exists.

## The Sui object model

Two places where Sui's object model shows through rather than being abstracted away:

- **Coin objects.** The portfolio surfaces `coinObjectCount` next to the balance, with an
  explanation. A balance being several distinct objects rather than one ledger row is
  unfamiliar coming from an account-model chain, and hiding it would be a missed chance to
  explain what makes Sui different.
- **Atomic multi-output deposits.** A single Bitcoin transaction can pay the deposit address
  on several outputs. Rather than one Sui transaction per output, they are batched into one
  PTB — either every output is recorded or none are. The UI groups detected outputs by txid
  to match, and says so on the row.

## DeepBook

Not yet integrated. Phase 2 of this project puts bridged hBTC to work by writing covered
calls and selling the premium into a DeepBook order book.

Worth recording now, because it shapes that phase: **there is no hBTC pool on DeepBook
today.** DeepBook's testnet `DBTC` is its own synthetic test asset, unrelated to Hashi. The
first task of Phase 2 is therefore to create the hBTC market itself via
`create_permissionless_pool`, which costs 500 DEEP — obtainable by swapping faucet SUI
through the existing `DEEP_SUI` pool.

## What we deliberately did not integrate

Walrus, Seal, and zkLogin are all in the brief, and none of them are here.

The brief also says depth beats breadth and warns specifically against "a superficial add-on
bolted on to qualify". Storing a JSON blob on Walrus to claim a third primitive would be
exactly that. Two primitives used properly is the deliberate choice, not a gap.
