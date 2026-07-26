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
import {
  makeClient,
  makeKeypair,
  send,
  arg,
  requireEnv,
  usdToFixed,
  formatUsd,
  printEnv,
} from './lib/sf.mjs';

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
const YEAR = 365 * 24 * HOUR;
const now = Date.now();

/** The vol the strikes are placed against. Matches `DEFAULT_IV` in the app. */
const vol = Number(arg('vol', 0.5));

/**
 * Strikes are placed in **standard deviations**, not in fixed percentages.
 *
 * A fixed offset is tenor-blind, and that is fatal for the short series: 5%
 * out of the money is a routine week for Bitcoin and a nine-sigma hour. Priced
 * at 50% vol, a 5%-OTM call expiring in an hour is worth $0.0000000 — so the
 * demo series, the one whose whole job is to be written and settled while
 * someone watches, had a premium of exactly zero and nothing to sell.
 *
 * One sigma at this vol and tenor is what makes a premium meaningful at every
 * expiry: ~0.5% for an hour, ~2.7% for a day, ~7% for a week. The comparisons
 * the four series exist to show survive the change — B and C share an expiry
 * and differ only in strike, B and D share a strike distance and differ only
 * in time.
 */
const SERIES = [
  { module: 'sf_call_a', witness: 'SF_CALL_A', symbol: 'sfCALL-A', sigmas: 1, expiry: now + aMinutes * MINUTE },
  { module: 'sf_call_b', witness: 'SF_CALL_B', symbol: 'sfCALL-B', sigmas: 1, expiry: now + DAY },
  { module: 'sf_call_c', witness: 'SF_CALL_C', symbol: 'sfCALL-C', sigmas: 2, expiry: now + DAY },
  { module: 'sf_call_d', witness: 'SF_CALL_D', symbol: 'sfCALL-D', sigmas: 1, expiry: now + 7 * DAY },
];

/** Strike `sigmas` standard deviations above spot, log-normally. */
function strikeFor(series) {
  const years = (series.expiry - now) / YEAR;
  return spot * Math.exp(series.sigmas * vol * Math.sqrt(years));
}

const client = makeClient();
const keypair = makeKeypair();
const sender = keypair.toSuiAddress();

console.log(`Spot ${formatUsd(usdToFixed(spot))}, initialising four series as ${sender}\n`);

const ids = {};

for (const series of SERIES) {
  const strike = usdToFixed(strikeFor(series));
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

printEnv({
  NEXT_PUBLIC_SERIES_A: ids['sfCALL-A'],
  NEXT_PUBLIC_SERIES_B: ids['sfCALL-B'],
  NEXT_PUBLIC_SERIES_C: ids['sfCALL-C'],
  NEXT_PUBLIC_SERIES_D: ids['sfCALL-D'],
});
console.log('Next: node scripts/report-price.mjs --watch   (nothing can settle without a feed)\n');
