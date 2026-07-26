/**
 * Point a wound-down series at a new strike and expiry.
 *
 * Run:
 *   node scripts/rearm-series.mjs --marker 01 --minutes 10
 *
 * ## Why this is better than creating another series
 *
 * The `Series` keeps its object id, so everything that referenced it still
 * does — and it keeps its coin type, so it keeps the DeepBook pool that cost
 * 500 DEEP to create. Re-arming is what makes thirty-two markers a ceiling on
 * *concurrent* series rather than on how many can ever exist.
 *
 * The contract will only allow it once the series has settled, once every
 * option token has been burned, and once every satoshi it owed has been
 * reclaimed. Those three checks are the whole reason reusing a coin type is
 * safe, so this script reports which one is failing rather than letting the
 * transaction abort with a bare code.
 */
import { Transaction } from '@mysten/sui/transactions';
import { makeClient, makeKeypair, send, arg, requireEnv, usdToFixed, formatUsd } from './lib/sf.mjs';

const PACKAGE = requireEnv('NEXT_PUBLIC_SATOSHIFLOW_PACKAGE');
const REGISTRY = requireEnv('NEXT_PUBLIC_SATOSHIFLOW_REGISTRY');
const ADMIN_CAP = requireEnv('SATOSHIFLOW_ADMIN_CAP');
const HBTC =
  process.env.HBTC_TYPE ??
  '0xfcea10cadbb553c4874201584abf68771592678952efd957b2e82c010c7f4360::btc::BTC';
const CLOCK = '0x6';

const marker = arg('marker');
if (marker === undefined) {
  console.error('Pass the marker to re-arm:  node scripts/rearm-series.mjs --marker 01 --minutes 10');
  process.exit(1);
}
const markerLabel = String(marker).padStart(2, '0');

const minutes = arg('minutes');
const days = arg('days');
if (minutes === undefined && days === undefined) {
  console.error('Pass a tenor:  --minutes 10   or   --days 7');
  process.exit(1);
}
const tenorMs = minutes !== undefined ? Number(minutes) * 60_000 : Number(days) * 86_400_000;

const vol = Number(arg('vol', 0.5));
const sigmas = Number(arg('sigmas', 1));
const explicitStrike = arg('strike');

const client = makeClient();
const keypair = makeKeypair();

const coinType = `${PACKAGE}::markers::SF_${markerLabel}`;
const seriesId = await seriesIdFor(coinType);

// Check the three preconditions here so a refusal names the reason. The
// contract enforces them regardless; this only turns an abort code into a
// sentence.
const { object: seriesObject } = await client.core.getObject({
  objectId: seriesId,
  include: { json: true },
});
const s = seriesObject.json;
const outstanding = Number(s.treasury?.total_supply?.value ?? 0);
const written = Number(s.total_written ?? 0);
const reclaimed = Number(s.total_reclaimed ?? 0);

if (!s.settled) {
  fail('it has not settled yet', 'Settle it first: the series must have a recorded settlement price.');
}
if (outstanding !== 0) {
  fail(
    `${outstanding / 1e8} option tokens are still outstanding`,
    'Holders must exercise (or burn) their tokens before the type can be reused.',
  );
}
if (written !== reclaimed) {
  fail(
    `${(written - reclaimed) / 1e8} hBTC of collateral has not been reclaimed`,
    'Writers must reclaim against their positions before the type can be reused.',
  );
}

const now = Date.now();
const expiryMs = now + tenorMs;

let strikeUsd;
if (explicitStrike !== undefined) {
  strikeUsd = Number(explicitStrike);
} else {
  const feedId = requireEnv('NEXT_PUBLIC_SATOSHIFLOW_PRICE_FEED');
  const { object } = await client.core.getObject({ objectId: feedId, include: { json: true } });
  const spot = Number(object.json?.price_usd ?? 0) / 100;
  if (!(spot > 0)) fail('the price feed has no observation', 'Run report-price.mjs, or pass --strike.');
  strikeUsd = spot * Math.exp(sigmas * vol * Math.sqrt(tenorMs / (365 * 24 * 60 * 60 * 1000)));
}

console.log(`Re-arming ${s.symbol} (SF_${markerLabel})`);
console.log(`  was   strike ${formatUsd(usdToFixed(Number(s.strike_usd) / 100))}`);
console.log(`  now   strike ${formatUsd(usdToFixed(strikeUsd))}`);
console.log(`        expires ${new Date(expiryMs).toISOString()}  (in ${Math.round(tenorMs / 60000)} min)\n`);

const tx = new Transaction();
tx.moveCall({
  target: `${PACKAGE}::covered_call::rearm_series`,
  typeArguments: [HBTC, coinType],
  arguments: [
    tx.object(ADMIN_CAP),
    tx.object(REGISTRY),
    tx.object(seriesId),
    tx.pure.u64(usdToFixed(strikeUsd)),
    tx.pure.u64(expiryMs),
    tx.object(CLOCK),
  ],
});

await send(client, tx, keypair, `re-arm ${s.symbol}`);
console.log(`\n  series ${seriesId} is live again, same id and same pool.\n`);

function fail(reason, remedy) {
  console.error(`✗ SF_${markerLabel} cannot be re-armed: ${reason}.\n  ${remedy}\n`);
  process.exit(1);
}

async function seriesIdFor(type) {
  const { object } = await client.core.getObject({ objectId: REGISTRY, include: { json: true } });
  const entries = object.json?.entries ?? [];
  for (const entry of entries) {
    const name = typeof entry.coin_type === 'string' ? entry.coin_type : entry.coin_type?.name ?? '';
    if (String(name).endsWith(`SF_${markerLabel}`)) return entry.series_id;
  }
  console.error(
    `✗ the registry has no entry for SF_${markerLabel}.\n` +
      `  Create it first with create-series.mjs, or check the marker number.`,
  );
  process.exit(1);
}
