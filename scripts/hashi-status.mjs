/**
 * Inspect the on-chain state of a Sui address's Hashi deposits and withdrawals.
 *
 * Read-only, signs nothing, needs no key. This is the tool to reach for when
 * the UI and reality appear to disagree — it prints exactly what the chain says.
 *
 *   node scripts/hashi-status.mjs <suiAddress>
 */
import { SuiGrpcClient } from '@mysten/sui/grpc';
import { hashi, witnessProgramToAddress } from '@mysten/hashi';

const address = process.argv[2];
if (!address) {
  console.error('usage: node scripts/hashi-status.mjs <suiAddress>');
  process.exit(1);
}

const client = new SuiGrpcClient({
  network: 'testnet',
  baseUrl: 'https://fullnode.testnet.sui.io:443',
}).$extend(hashi());

const mins = (ms) => `${((Date.now() - Number(ms)) / 60000).toFixed(0)}m ago`;

const balance = await client.hashi.view.balance(address);
console.log(`hBTC balance: ${balance.totalBalance} sats (${balance.coinObjectCount} coin objects)`);

const history = await client.hashi.view.transactionHistory(address);
console.log(`\n${history.length} operation(s), newest first:\n`);

for (const item of history) {
  if (item.kind === 'deposit') {
    console.log(`DEPOSIT  ${item.amountSats} sats   ${mins(item.timestampMs)}`);
    console.log(`  sui      ${item.suiTxDigest}`);
    console.log(`  btc      ${item.btcTxid}:${item.btcVout}`);
    console.log(`  approved ${item.approved}`);
    if (item.confirmableAtMs) {
      const left = (Number(item.confirmableAtMs) - Date.now()) / 60000;
      console.log(`  mintable ${left > 0 ? `in ${left.toFixed(1)}m` : 'now'}`);
    }
  } else {
    console.log(`WITHDRAW ${item.btcAmountSats} sats   ${mins(item.timestampMs)}`);
    console.log(`  sui      ${item.suiTxDigest}`);
    console.log(`  status   ${item.status}`);
    console.log(`  payout   ${item.btcTxid ?? '(not broadcast yet)'}`);
    // withdrawalStatus returns bitcoinAddress empty; history is the populated one.
    console.log(
      `  dest     ${
        item.bitcoinAddress?.length ? witnessProgramToAddress(item.bitcoinAddress, 'signet') : '?'
      }`,
    );
  }
  console.log('');
}
