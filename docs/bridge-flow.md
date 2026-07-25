# Bridge flows

## Protocol parameters

Read live from the Hashi governance object via `view.all()`. Measured on Sui testnet,
2026-07-25:

| Parameter | Value | What it means |
|---|---|---|
| `bitcoinDepositMinimum` | **30,000 sats** | Smaller deposits are rejected on-chain |
| `bitcoinWithdrawalMinimum` | **30,000 sats** | |
| `bitcoinConfirmationThreshold` | **6 blocks** | Signet targets one block per 10 min |
| `bitcoinDepositTimeDelayMs` | **10 minutes** | Safety window *after* approval, before minting |
| `withdrawalCancellationCooldownMs` | **60 minutes** | Before a withdrawal may be cancelled |
| `worstCaseNetworkFee` | **29,454 sats** | Maximum deducted from a withdrawal |

Two consequences worth internalising:

**A deposit takes roughly 70 minutes.** Six signet confirmations (~60 min) plus the 10-minute
post-approval delay. This is not a bug and not something the UI can shorten — it is the
protocol's security model. It is also why the app is built around resumable, persisted
progress rather than a form you wait in front of.

**A minimum withdrawal nets almost nothing.** The worst-case fee (29,454) sits just under the
minimum (30,000), so withdrawing exactly the minimum yields 546 sats — precisely the Bitcoin
dust relay floor. The withdrawal form therefore emphasises *net received*, not the amount
entered.

## Deposit: BTC → hBTC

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

### Notable behaviours

**Detection precedes confirmation.** The watcher polls mempool.space and shows the
transaction while it is still unconfirmed. The user sees progress within ~20 seconds of
broadcasting rather than after an hour of silence.

**Recording does not require confirmations.** The committee counts confirmations itself, so
the deposit can be recorded immediately. The UI says so explicitly, because the natural
assumption is the opposite and waiting would add an hour of dead time for nothing.

**Multiple outputs batch into one transaction.** A single Bitcoin transaction can pay the
deposit address more than once. The SDK emits a `utxo_id`/`utxo`/`deposit` triple per output
inside one PTB, so it is atomic: every output is recorded, or none are. The UI groups
detected outputs by txid to match.

**Byte order.** `txid` is passed in **display order** — the form mempool.space and
`bitcoin-cli` show — with a `0x` prefix. The SDK reverses it to internal order itself.
Pre-reversing would leave the committee searching for a transaction that does not exist, and
the deposit would silently never confirm.

**Duplicate protection.** Every candidate is checked against `view.findUsedUtxos` before the
submit button is enabled. Re-submitting a consumed UTXO aborts on-chain; catching it
client-side means no wasted gas and no confusing failure.

## Withdrawal: hBTC → BTC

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

### Cancellation

Three conditions, all enforced on-chain and all mirrored client-side so the button is only
live when the transaction would actually succeed:

1. Caller is the original requester.
2. Status is still `Requested` or `Approved` — not past committee commitment.
3. `withdrawalCancellationCooldownMs` (60 minutes) has elapsed.

Each failing condition names itself in the disabled button's tooltip. The cooldown renders as
a live countdown.

### Address handling

Destination addresses are validated with `bitcoinAddressToWitnessProgram` — the same codec
the SDK runs before signing. Supported: native SegWit (`tb1q…`) and Taproot (`tb1p…`).

> **Signet and testnet3 share the `tb` HRP.** A testnet3 address passes every validation check
> and the coins will never arrive. No validator can catch this; the form warns in copy.

## Error states

| Condition | Behaviour |
|---|---|
| Protocol paused | Status pill flips to Paused; submit blocked with reason |
| Below minimum | Blocked pre-flight, actual minimum shown |
| UTXO already used | Blocked pre-flight, explained, no wallet prompt |
| Mainnet/regtest/legacy address | Specific message naming the mistake |
| Corrupted bech32 checksum | Rejected before signing |
| Insufficient SUI gas | Warning card before the user attempts anything |
| Guardian unreachable | Capacity meter degrades alone; rest of app unaffected |
| GraphQL unreachable | History returns confirmed set + explanatory footnote |
| mempool.space unreachable | Detection degrades; Bitcoin is unaffected and explained |
| Wallet rejection | Neutral styling, input preserved, retry works |
| Deposit expired | Terminal state explaining the BTC was *not* taken |
