/**
 * Initialise the four option series against a live spot price.
 *
 * Run:
 *   SUI_SECRET_KEY=… node scripts/init-series.mjs --spot 68450 [--a-minutes 60]
 *
 * Strike and expiry are parameters on the shared `Series` object rather than
 * constants in the Move modules, precisely so they can be set here, against
 * the price the market is actually at, instead of guessed while writing code.
 *
 * ## Series A is timed for the demo, deliberately
 *
 * `Clock` cannot be fast-forwarded on testnet. If every series expired in a
 * week, settlement — the more interesting half of the product — could only
 * ever be described, never shown. So A expires inside the session. Re-arming
 * it means republishing the package; see the note in `publish.mjs`.
 */
import { Transaction } from '@mysten/sui/transactions';
import { makeClient, makeKeypair, send, arg, requireEnv, usdToFixed, formatUsd } from './lib/sf.mjs';

const PACKAGE = requireEnv('NEXT_PUBLIC_SATOSHIFLOW_PACKAGE');
const VAULT = requireEnv('NEXT_PUBLIC_SATOSHIFLOW_VAULT');
const ADMIN_CAP = requireEnv('SATOSHIFLOW_ADMIN_CAP');
const HBTC =
  process.env.HBTC_TYPE ??
  '0xfcea10cadbb553c4874201584abf68771592678952efd957b2e82c010c7f4360::btc::BTC';

const spot = Number(arg('spot'));
if (!(spot > 0)) {
  console.error('Pass the live BTC price:  node scripts/init-series.mjs --spot 68450');
  process.exit(1);
}

const aMinutes = Number(arg('a-minutes', 60));
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const now = Date.now();

/** Strike offsets chosen to make the strike/premium trade-off visible. */
const SERIES = [
  { module: 'sf_call_a', witness: 'SF_CALL_A', symbol: 'sfCALL-A', otm: 0.05, expiry: now + aMinutes * MINUTE },
  { module: 'sf_call_b', witness: 'SF_CALL_B', symbol: 'sfCALL-B', otm: 0.05, expiry: now + DAY },
  { module: 'sf_call_c', witness: 'SF_CALL_C', symbol: 'sfCALL-C', otm: 0.1, expiry: now + DAY },
  { module: 'sf_call_d', witness: 'SF_CALL_D', symbol: 'sfCALL-D', otm: 0.05, expiry: now + 7 * DAY },
];

const client = makeClient();
const keypair = makeKeypair();
const sender = keypair.toSuiAddress();

console.log(`Spot ${formatUsd(usdToFixed(spot))}, initialising four series as ${sender}\n`);

const ids = {};

for (const series of SERIES) {
  const strike = usdToFixed(spot * (1 + series.otm));
  const type = `${PACKAGE}::${series.module}::${series.witness}`;

  // The TreasuryCap was transferred to the publisher by the module's `init`.
  // It is handed over here and locked inside the shared Series, after which no
  // address holds it and minting is only possible through `write_call`.
  const { objects } = await client.core.listOwnedObjects({
    owner: sender,
    type: `0x2::coin::TreasuryCap<${type}>`,
  });
  if (objects.length !== 1) {
    console.error(
      `✗ expected one TreasuryCap for ${series.symbol}, found ${objects.length}.\n` +
        `  If this is zero, the series has already been initialised — a cap can only be used once.`,
    );
    process.exit(1);
  }

  const tx = new Transaction();
  tx.moveCall({
    target: `${PACKAGE}::covered_call::init_series`,
    typeArguments: [HBTC, type],
    arguments: [
      tx.object(ADMIN_CAP),
      tx.object(VAULT),
      tx.object(objects[0].objectId),
      tx.pure.vector('u8', Array.from(new TextEncoder().encode(series.symbol))),
      tx.pure.u64(strike),
      tx.pure.u64(series.expiry),
      tx.object('0x6'),
    ],
  });

  const result = await send(client, tx, keypair, `init ${series.symbol}`);
  const objectId = result.createdOne('::covered_call::Series<');
  ids[series.symbol] = objectId;

  console.log(
    `    strike ${formatUsd(strike)}  expires ${new Date(series.expiry).toISOString()}  ${objectId}`,
  );
}

console.log('\n─── paste into .env.local ───────────────────────────────────');
console.log(`NEXT_PUBLIC_SERIES_A=${ids['sfCALL-A']}`);
console.log(`NEXT_PUBLIC_SERIES_B=${ids['sfCALL-B']}`);
console.log(`NEXT_PUBLIC_SERIES_C=${ids['sfCALL-C']}`);
console.log(`NEXT_PUBLIC_SERIES_D=${ids['sfCALL-D']}`);
console.log('─────────────────────────────────────────────────────────────\n');
console.log('Next: node scripts/report-price.mjs --watch   (nothing can settle without a feed)\n');
