/**
 * Publish BTC/USD observations to the settlement price feed.
 *
 * Run once:   SUI_SECRET_KEY=… node scripts/report-price.mjs
 * Or keep it: SUI_SECRET_KEY=… node scripts/report-price.mjs --watch --every 60
 *
 * ## What this is, honestly
 *
 * This is the trusted part. The `OracleCap` this script holds is the one
 * capability in SatoshiFlow that can influence what a series settles at, and
 * pretending otherwise would be the only genuinely dishonest thing in the
 * project. What the contract does enforce is that an observation used for
 * settlement was taken **after** the expiry and **not long after** it, and that
 * the price is recorded on the series with its provenance — so a settlement is
 * auditable from one event forever, even though the reporter is us.
 *
 * The price is read from Pyth's BTC/USD Hermes endpoint and cross-checked
 * against the DeepBook `DBTC/DBUSDC` mid. If the two disagree by more than the
 * tolerance the script refuses to publish rather than settling a series on a
 * number it cannot corroborate.
 */
import { deepbook } from '@mysten/deepbook-v3';
import { Transaction } from '@mysten/sui/transactions';
import { makeClient, makeKeypair, send, arg, requireEnv, usdToFixed, formatUsd } from './lib/sf.mjs';

const PACKAGE = requireEnv('NEXT_PUBLIC_SATOSHIFLOW_PACKAGE');
const FEED = requireEnv('NEXT_PUBLIC_SATOSHIFLOW_PRICE_FEED');
const ORACLE_CAP = requireEnv('SATOSHIFLOW_ORACLE_CAP');

/** Pyth's BTC/USD feed id, the same one DeepBook wires for DBTC. */
const PYTH_FEED_ID = '0xe62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43';
const HERMES = process.env.PYTH_HERMES ?? 'https://hermes.pyth.network';

const watch = process.argv.includes('--watch');
const everySeconds = Number(arg('every', 60));
const tolerance = Number(arg('tolerance', 0.05));

/** `--price 72000` publishes that number instead of reading Pyth. See below. */
const forcedPriceArg = arg('price');
const forcedPrice = forcedPriceArg === undefined ? null : Number(forcedPriceArg);
if (forcedPrice !== null && !(forcedPrice > 0)) {
  console.error('--price must be a positive number of dollars, e.g. --price 72000');
  process.exit(1);
}

const keypair = makeKeypair();
const client = makeClient();
const reader = makeClient(deepbook({ address: keypair.toSuiAddress() }));

async function pythPrice() {
  const url = `${HERMES}/v2/updates/price/latest?ids[]=${PYTH_FEED_ID}`;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Hermes returned ${response.status}`);
  const body = await response.json();
  const entry = body?.parsed?.[0]?.price;
  if (!entry) throw new Error('Hermes response had no parsed price');
  // Pyth prices are an integer plus a (negative) exponent.
  return Number(entry.price) * 10 ** Number(entry.expo);
}

async function deepbookMid() {
  try {
    return await reader.deepbook.midPrice('DBTC_DBUSDC');
  } catch {
    // A thin or empty testnet pool is expected and is not a reason to stop.
    return null;
  }
}

async function reportOnce() {
  // `--price` forces an observation instead of reading Pyth. This exists so a
  // demo can show what settlement does at a price the market is not currently
  // at — in the money, at the strike, far out — without waiting for Bitcoin to
  // oblige. It is loud on purpose: a forced price that looked like a real one
  // would make every screenshot taken afterwards unreadable.
  if (forcedPrice !== null) {
    console.log(`  ⚠ SIMULATED ${formatUsd(usdToFixed(forcedPrice))} — not from Pyth`);
    const tx = new Transaction();
    tx.moveCall({
      target: `${PACKAGE}::oracle::report`,
      arguments: [
        tx.object(ORACLE_CAP),
        tx.object(FEED),
        tx.pure.u64(usdToFixed(forcedPrice)),
        tx.object('0x6'),
      ],
    });
    await send(client, tx, keypair, `report ${formatUsd(usdToFixed(forcedPrice))} (simulated)`);
    return;
  }

  const pyth = await pythPrice();
  const mid = await deepbookMid();

  if (mid !== null && mid > 0) {
    const drift = Math.abs(mid - pyth) / pyth;
    const verdict = drift <= tolerance ? 'agrees' : 'DISAGREES';
    console.log(
      `  pyth ${formatUsd(usdToFixed(pyth))}  ·  deepbook mid ${formatUsd(usdToFixed(mid))}  ·  ${verdict} (${(drift * 100).toFixed(2)}%)`,
    );
    if (drift > tolerance) {
      console.error(
        `✗ refusing to publish: the two sources are ${(drift * 100).toFixed(2)}% apart, over the ${(tolerance * 100).toFixed(0)}% tolerance.\n` +
          `  Raise --tolerance only if you have looked at why they disagree.`,
      );
      return;
    }
  } else {
    console.log(`  pyth ${formatUsd(usdToFixed(pyth))}  ·  deepbook mid unavailable (thin pool)`);
  }

  const tx = new Transaction();
  tx.moveCall({
    target: `${PACKAGE}::oracle::report`,
    arguments: [
      tx.object(ORACLE_CAP),
      tx.object(FEED),
      tx.pure.u64(usdToFixed(pyth)),
      tx.object('0x6'),
    ],
  });

  await send(client, tx, keypair, `report ${formatUsd(usdToFixed(pyth))}`);
}

await reportOnce();

if (watch) {
  console.log(`\nWatching — reporting every ${everySeconds}s. Ctrl-C to stop.\n`);
  setInterval(() => {
    reportOnce().catch((error) => console.error(`  ! ${error.message}`));
  }, everySeconds * 1000);
}
