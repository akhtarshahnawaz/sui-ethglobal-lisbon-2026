/**
 * Spike S-1 / S-6: prove the Hashi SDK wiring and measure protocol parameters.
 *
 * Run:  node scripts/spike-hashi.mjs [suiAddress]
 *
 * Read-only. Signs nothing, needs no key.
 */
import { SuiGrpcClient } from '@mysten/sui/grpc';
import { hashi, bitcoinAddressToWitnessProgram } from '@mysten/hashi';

const SAMPLE_ADDRESS =
  process.argv[2] ?? '0x0000000000000000000000000000000000000000000000000000000000000001';

const client = new SuiGrpcClient({
  network: 'testnet',
  baseUrl: 'https://fullnode.testnet.sui.io:443',
}).$extend(hashi());

const ms = (v) => `${(Number(v) / 1000).toFixed(0)}s (${(Number(v) / 60000).toFixed(1)} min)`;

console.log('--- governance config (view.all) ---');
const cfg = await client.hashi.view.all();
for (const [k, v] of Object.entries(cfg)) {
  const shown =
    v instanceof Uint8Array
      ? `Uint8Array(${v.length})`
      : typeof v === 'bigint'
        ? v.toString()
        : String(v);
  console.log(`  ${k.padEnd(34)} ${shown}`);
}

console.log('\n--- derived timings (S-6) ---');
console.log(`  confirmation threshold             ${cfg.bitcoinConfirmationThreshold} blocks`);
console.log(`  deposit time delay                 ${ms(cfg.bitcoinDepositTimeDelayMs)}`);
console.log(`  withdrawal cancellation cooldown   ${ms(cfg.withdrawalCancellationCooldownMs)}`);
console.log(`  deposit minimum                    ${cfg.bitcoinDepositMinimum} sats`);
console.log(`  withdrawal minimum                 ${cfg.bitcoinWithdrawalMinimum} sats`);
console.log(`  worst case network fee             ${cfg.worstCaseNetworkFee} sats`);

console.log('\n--- deposit address derivation ---');
const addr = await client.hashi.generateDepositAddress({ suiAddress: SAMPLE_ADDRESS });
console.log(`  sui  ${SAMPLE_ADDRESS}`);
console.log(`  btc  ${addr}`);
const again = await client.hashi.generateDepositAddress({ suiAddress: SAMPLE_ADDRESS });
console.log(`  deterministic: ${addr === again ? 'YES' : 'NO — PROBLEM'}`);

console.log('\n--- witness program round trip ---');
const wp = bitcoinAddressToWitnessProgram(addr, 'signet');
console.log(`  version ${wp.version}, program ${wp.program.length} bytes`);

console.log('\n--- unsigned transaction builders ---');
const depositTx = client.hashi.tx.deposit({
  txid: `0x${'ab'.repeat(32)}`,
  utxos: [{ vout: 0, amountSats: 100_000n }],
  recipient: SAMPLE_ADDRESS,
});
console.log(`  tx.deposit            -> ${depositTx.constructor.name}`);
const wdTx = client.hashi.tx.requestWithdrawal({ amount: 50_000n, bitcoinAddress: wp.program });
console.log(`  tx.requestWithdrawal  -> ${wdTx.constructor.name}`);

console.log('\n--- balance + guardian ---');
const bal = await client.hashi.view.balance(SAMPLE_ADDRESS);
console.log(`  hBTC balance ${bal.totalBalance} sats across ${bal.coinObjectCount} objects`);
try {
  const lim = await client.hashi.guardian.limiterStatus();
  console.log(
    `  guardian: ${lim.availableNowSats} sats available, bucket ${lim.bucketFillPercent.toFixed(1)}% full`,
  );
} catch (e) {
  console.log(`  guardian unavailable: ${e.name}: ${e.message}`);
}

console.log('\n--- findUsedUtxos ---');
const used = await client.hashi.view.findUsedUtxos([{ txid: `0x${'ab'.repeat(32)}`, vout: 0 }]);
console.log(`  ${JSON.stringify(used, (_, v) => (typeof v === 'bigint' ? v.toString() : v))}`);
