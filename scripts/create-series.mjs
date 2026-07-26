/**
 * Create one option series, on demand, without publishing anything.
 *
 * Run:
 *   node scripts/create-series.mjs --minutes 10
 *   node scripts/create-series.mjs --minutes 10 --strike 66000
 *   node scripts/create-series.mjs --days 7 --sigmas 1
 *
 * ## What this replaces
 *
 * `init-series.mjs` initialises the four fixed `sf_call_*` series and can only
 * ever do it once, because each of those coin types is created by a one-time
 * witness at publish. This script uses a marker from `satoshiflow::markers`
 * instead, whose currency is minted at call time — so a series is an operation,
 * not a deployment.
 *
 * ## Two calls, one transaction
 *
 * Sui's verifier rejects `coin_registry::new_currency<T>` unless `T` is declared
 * in the calling module, so there is no generic mint. `markers::mint_cap_NN`
 * returns the cap and `covered_call::create_series` consumes it, both in the
 * same programmable transaction — the cap never exists between transactions and
 * so never belongs to an address.
 *
 * ## Picking the marker
 *
 * Free markers are worked out from the registry: a marker is taken while it
 * backs a series that has not been retired. A wound-down series can be re-armed
 * instead of consuming a new marker — see `rearm-series.mjs` — which is what
 * keeps thirty-two a limit on concurrent series rather than on total ones.
 */
import { execFileSync } from 'node:child_process';
import { testnetCoins } from '@mysten/deepbook-v3';
import { Transaction } from '@mysten/sui/transactions';
import { makeClient, makeKeypair, send, arg, requireEnv, usdToFixed, formatUsd } from './lib/sf.mjs';

const PACKAGE = requireEnv('NEXT_PUBLIC_SATOSHIFLOW_PACKAGE');
const VAULT = requireEnv('NEXT_PUBLIC_SATOSHIFLOW_VAULT');
const REGISTRY = requireEnv('NEXT_PUBLIC_SATOSHIFLOW_REGISTRY');
const ADMIN_CAP = requireEnv('SATOSHIFLOW_ADMIN_CAP');
const HBTC =
  process.env.HBTC_TYPE ??
  '0xfcea10cadbb553c4874201584abf68771592678952efd957b2e82c010c7f4360::btc::BTC';

/** The framework's singleton `CoinRegistry`. Fixed address, shared. */
const COIN_REGISTRY = '0xc';
const CLOCK = '0x6';
const MARKER_COUNT = 32;
/** DeepBook charges this to open a permissionless pool. DEEP has six decimals. */
const POOL_COST_DEEP = 500_000_000n;
/** From the SDK rather than hardcoded — the mainnet and testnet types differ. */
const DEEP_TYPE = testnetCoins.DEEP.type;

const minutes = arg('minutes');
const days = arg('days');
if (minutes === undefined && days === undefined) {
  console.error(
    'Pass a tenor:\n' +
      '  --minutes 10     a series that expires in ten minutes\n' +
      '  --days 7         a series that expires in a week\n',
  );
  process.exit(1);
}
const tenorMs = minutes !== undefined ? Number(minutes) * 60_000 : Number(days) * 86_400_000;
if (!(tenorMs > 0)) {
  console.error('Tenor must be positive.');
  process.exit(1);
}

const vol = Number(arg('vol', 0.5));
const sigmas = Number(arg('sigmas', 1));
const explicitStrike = arg('strike');

const client = makeClient();
const keypair = makeKeypair();
const sender = keypair.toSuiAddress();

const now = Date.now();
const expiryMs = now + tenorMs;

// Strike in standard deviations unless one was given outright. A fixed
// percentage is tenor-blind, and for a ten-minute series that is the difference
// between a premium and a rounding error.
let strikeUsd;
if (explicitStrike !== undefined) {
  strikeUsd = Number(explicitStrike);
} else {
  const spot = await spotFromFeed();
  const years = tenorMs / (365 * 24 * 60 * 60 * 1000);
  strikeUsd = spot * Math.exp(sigmas * vol * Math.sqrt(years));
}
if (!(strikeUsd > 0)) {
  console.error('Could not determine a strike. Pass one with --strike.');
  process.exit(1);
}

const marker = await firstFreeMarker();
const markerLabel = String(marker).padStart(2, '0');
const coinType = `${PACKAGE}::markers::SF_${markerLabel}`;
const symbol = arg('symbol', `sfCALL-${markerLabel}`);

console.log(`Creating ${symbol} as ${sender}`);
console.log(`  marker    SF_${markerLabel}`);
console.log(`  strike    ${formatUsd(usdToFixed(strikeUsd))}`);
console.log(`  expires   ${new Date(expiryMs).toISOString()}  (in ${Math.round(tenorMs / 60000)} min)\n`);

const bytes = (text) => Array.from(new TextEncoder().encode(text));

const tx = new Transaction();

// The cap is a result, not an input: it is minted and consumed inside this one
// transaction and never lands in an account.
const treasury = tx.moveCall({
  target: `${PACKAGE}::markers::mint_cap_${markerLabel}`,
  arguments: [
    tx.object(COIN_REGISTRY),
    tx.pure.vector('u8', bytes(symbol)),
    tx.pure.vector('u8', bytes(`SatoshiFlow Call ${markerLabel}`)),
    tx.pure.vector(
      'u8',
      bytes('Covered call on hBTC, cash-settled at expiry from collateral held by the SatoshiFlow vault.'),
    ),
  ],
});

tx.moveCall({
  target: `${PACKAGE}::covered_call::create_series`,
  typeArguments: [HBTC, coinType],
  arguments: [
    tx.object(ADMIN_CAP),
    tx.object(REGISTRY),
    tx.object(VAULT),
    treasury,
    tx.pure.vector('u8', bytes(symbol)),
    tx.pure.u64(usdToFixed(strikeUsd)),
    tx.pure.u64(expiryMs),
    tx.object(CLOCK),
  ],
});

const result = await send(client, tx, keypair, `create ${symbol}`);
const seriesId = result.createdOne('::covered_call::Series<');

console.log(`\n  series    ${seriesId}`);
console.log(`  type      ${coinType}\n`);
console.log('The registry now lists it. Nothing needs to go into .env.local.\n');

// A series without a market is an option nobody can sell, so try for one — but
// a pool costs 500 DEEP, and not having it is a reason to say so rather than a
// reason to have failed. The series is already created and safe either way.
await maybeCreatePool();

console.log(`Next: node scripts/report-price.mjs --watch   (nothing can settle without a feed)\n`);

async function maybeCreatePool() {
  if (process.argv.includes('--no-pool')) return;

  let deep = 0n;
  try {
    const { balance } = await client.core.getBalance({ owner: sender, coinType: DEEP_TYPE });
    deep = BigInt(balance.balance);
  } catch {
    // Never having held DEEP reads as an error on some nodes rather than zero.
  }

  const whole = Number(deep) / 1e6;
  if (deep < POOL_COST_DEEP) {
    console.log(`No premium market: a DeepBook pool costs 500 DEEP and this account holds ${whole.toFixed(2)}.`);
    console.log(`  Get some:  node scripts/seed-deep.mjs --sui 6      (500 DEEP is about 4.5 SUI)`);
    console.log(`  Then:      node scripts/create-pool.mjs --marker ${markerLabel}\n`);
    return;
  }

  console.log(`Holding ${whole.toFixed(2)} DEEP — creating the premium market.\n`);
  try {
    execFileSync(process.execPath, ['scripts/create-pool.mjs', '--marker', markerLabel], {
      stdio: 'inherit',
    });
  } catch {
    console.error(
      `\n✗ the series exists but its pool could not be created.\n` +
        `  Re-run: node scripts/create-pool.mjs --marker ${markerLabel}\n`,
    );
  }
}

/** Spot from the settlement feed, which is the price everything else uses. */
async function spotFromFeed() {
  const feedId = requireEnv('NEXT_PUBLIC_SATOSHIFLOW_PRICE_FEED');
  const { object } = await client.core.getObject({ objectId: feedId, include: { json: true } });
  const price = Number(object.json?.price_usd ?? 0) / 100;
  if (!(price > 0)) {
    console.error(
      '✗ the price feed has no observation yet, so there is no spot to place a strike against.\n' +
        '  Run report-price.mjs first, or pass --strike explicitly.',
    );
    process.exit(1);
  }
  return price;
}

/**
 * The lowest marker not currently backing a live series.
 *
 * Reads the registry rather than tracking state locally, so two operators
 * cannot pick the same marker and discover it only when the second transaction
 * aborts with `EMarkerInUse`.
 */
async function firstFreeMarker() {
  const explicit = arg('marker');
  if (explicit !== undefined) return Number(explicit);

  const { object } = await client.core.getObject({ objectId: REGISTRY, include: { json: true } });
  const entries = object.json?.entries ?? [];

  const taken = new Set();
  for (const entry of entries) {
    if (entry.retired) continue;
    // `coin_type` is the fully qualified name; the marker is its last segment.
    const name = typeof entry.coin_type === 'string' ? entry.coin_type : entry.coin_type?.name ?? '';
    const match = String(name).match(/SF_(\d{2})$/);
    if (match) taken.add(Number(match[1]));
  }

  for (let i = 1; i <= MARKER_COUNT; i++) {
    if (!taken.has(i)) return i;
  }

  console.error(
    `✗ all ${MARKER_COUNT} markers are backing live series.\n` +
      `  Re-arm a settled one with rearm-series.mjs rather than publishing more markers.`,
  );
  process.exit(1);
}
