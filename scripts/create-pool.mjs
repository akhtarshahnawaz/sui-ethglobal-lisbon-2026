/**
 * Create a permissionless DeepBook pool.
 *
 * Run:
 *   SUI_SECRET_KEY=… node scripts/create-pool.mjs --series A
 *   SUI_SECRET_KEY=… node scripts/create-pool.mjs --hbtc-spot
 *
 * Costs 500 DEEP per pool. Run `seed-deep.mjs` first.
 *
 * ## Tick, lot and minimum sizing
 *
 * Getting these wrong is the classic way a new order book ends up unusable —
 * orders are rejected for reasons that read like a type error, and by then the
 * 500 DEEP is spent. The defaults below are derived rather than guessed:
 *
 *   - **Option pools.** The premium on a short-tenor 5%-OTM BTC call is single
 *     to low-triple-digit dollars, so a $0.01 tick is fine granularity and a
 *     0.0001 token lot is about a hundredth of a cent of notional. `minSize`
 *     is 0.001 tokens so a resting order is never dust.
 *   - **The hBTC spot pool.** With hBTC around $70k, a $1 tick, a 0.00001 hBTC
 *     lot (~$0.70) and a 0.0001 hBTC minimum (~$7) match how the existing
 *     DBTC/DBUSDC pool is scaled.
 *
 * Override any of them with --tick, --lot, --min if the live book says
 * otherwise.
 */
import { deepbook, testnetCoins } from '@mysten/deepbook-v3';
import { Transaction } from '@mysten/sui/transactions';
import { makeClient, makeKeypair, send, arg, requireEnv } from './lib/sf.mjs';

const HBTC_TYPE =
  process.env.HBTC_TYPE ??
  '0xfcea10cadbb553c4874201584abf68771592678952efd957b2e82c010c7f4360::btc::BTC';
const HASHI_PACKAGE = HBTC_TYPE.split('::')[0];

const seriesKey = arg('series');
const markerKey = arg('marker');
const hbtcSpot = process.argv.includes('--hbtc-spot');

if (!seriesKey && !markerKey && !hbtcSpot) {
  console.error(
    'Pass one of:\n' +
      '  --marker 01      a dynamically created series (create-series.mjs)\n' +
      '  --series A|B|C|D one of the four fixed series (init-series.mjs)\n' +
      '  --hbtc-spot      the hBTC/DBUSDC market\n',
  );
  process.exit(1);
}

const MODULES = { A: 'sf_call_a', B: 'sf_call_b', C: 'sf_call_c', D: 'sf_call_d' };
const WITNESSES = { A: 'SF_CALL_A', B: 'SF_CALL_B', C: 'SF_CALL_C', D: 'SF_CALL_D' };

const keypair = makeKeypair();
const address = keypair.toSuiAddress();

let baseKey;
let coins = { ...testnetCoins };

if (hbtcSpot) {
  baseKey = 'HBTC';
  coins.HBTC = { address: HASHI_PACKAGE, type: HBTC_TYPE, scalar: 1e8 };
} else if (markerKey) {
  // A marker series: the coin type is derived from the marker number rather
  // than from a per-series module, and the pool outlives any one arm of it —
  // re-arming keeps the type, so this 500 DEEP is paid once ever.
  const packageId = requireEnv('NEXT_PUBLIC_SATOSHIFLOW_PACKAGE');
  const label = String(markerKey).padStart(2, '0');
  baseKey = `SFCALL_${label}`;
  coins[baseKey] = {
    address: packageId,
    type: `${packageId}::markers::SF_${label}`,
    scalar: 1e8,
  };
} else {
  const packageId = requireEnv('NEXT_PUBLIC_SATOSHIFLOW_PACKAGE');
  const key = seriesKey.toUpperCase();
  if (!MODULES[key]) {
    console.error(`Unknown series "${seriesKey}". Use A, B, C or D.`);
    process.exit(1);
  }
  baseKey = `SFCALL_${key}`;
  coins[baseKey] = {
    address: packageId,
    type: `${packageId}::${MODULES[key]}::${WITNESSES[key]}`,
    scalar: 1e8,
  };
}

const defaults = hbtcSpot
  ? { tick: 1, lot: 0.00001, min: 0.0001 }
  : { tick: 0.01, lot: 0.0001, min: 0.001 };

const tickSize = Number(arg('tick', defaults.tick));
const lotSize = Number(arg('lot', defaults.lot));
const minSize = Number(arg('min', defaults.min));

const client = makeClient(deepbook({ address, coins }));

console.log(`Creating ${baseKey}/DBUSDC as ${address}`);
console.log(`  base ${coins[baseKey].type}`);
console.log(`  tick ${tickSize}   lot ${lotSize}   min ${minSize}`);
console.log(`  cost 500 DEEP\n`);

const tx = new Transaction();
tx.add(
  client.deepbook.deepBook.createPermissionlessPool({
    baseCoinKey: baseKey,
    quoteCoinKey: 'DBUSDC',
    tickSize,
    lotSize,
    minSize,
  }),
);

const result = await send(client, tx, keypair, `create ${baseKey}/DBUSDC`);
const poolId = result.createdOne('::pool::Pool<');

if (markerKey) {
  // A marker series records its pool on chain, so there is nothing to paste.
  const label = String(markerKey).padStart(2, '0');
  const registerTx = new Transaction();
  registerTx.moveCall({
    target: `${requireEnv('NEXT_PUBLIC_SATOSHIFLOW_PACKAGE')}::registry::set_pool`,
    typeArguments: [`${requireEnv('NEXT_PUBLIC_SATOSHIFLOW_PACKAGE')}::markers::SF_${label}`],
    arguments: [
      registerTx.object(requireEnv('SATOSHIFLOW_ADMIN_CAP')),
      registerTx.object(requireEnv('NEXT_PUBLIC_SATOSHIFLOW_REGISTRY')),
      registerTx.pure.id(poolId),
    ],
  });
  await send(client, registerTx, keypair, `record pool on SF_${label}`);
  console.log(`\n  pool ${poolId} recorded in the registry. Nothing to paste.\n`);
} else {
  const envKey = hbtcSpot
    ? 'NEXT_PUBLIC_POOL_HBTC_DBUSDC'
    : `NEXT_PUBLIC_POOL_SERIES_${seriesKey.toUpperCase()}`;

  console.log('\n─── paste into .env.local ───────────────────────────────────');
  console.log(`${envKey}=${poolId}`);
  console.log('─────────────────────────────────────────────────────────────');
  console.log('\nAlso record it in plan/02-technical-reference.md §4.\n');
}
