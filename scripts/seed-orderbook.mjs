/**
 * Market-maker for an option series' premium book.
 *
 * Run:
 *   SUI_SECRET_KEY=<wallet 2> node scripts/seed-orderbook.mjs --marker 01 --spread 0.15
 *
 * ## Say this out loud in the demo
 *
 * There is no organic option flow on Sui testnet. This script posts a
 * two-sided book from a second wallet so the demo has a counterparty. Every
 * judge already knows testnet has no flow, so the only version of this that
 * costs credibility is the one that pretends otherwise. The matching, the
 * fills, the collateral and the settlement are real; the counterparty is us.
 *
 * The quotes are centred on the Black–Scholes fair value at the series' strike
 * and time to expiry, not on a hardcoded number, so the book stays sensible as
 * the series decays and as spot moves.
 */
import { deepbook, testnetCoins } from '@mysten/deepbook-v3';
import { Transaction } from '@mysten/sui/transactions';
import { makeClient, makeKeypair, send, arg, requireEnv, formatUsd, usdToFixed } from './lib/sf.mjs';

const PACKAGE = requireEnv('NEXT_PUBLIC_SATOSHIFLOW_PACKAGE');
const seriesKey = (arg('series', 'A') ?? 'A').toUpperCase();
const spreadFraction = Number(arg('spread', 0.15));
const size = Number(arg('size', 0.01));
const levels = Number(arg('levels', 3));
const refreshSeconds = Number(arg('every', 45));
const volatility = Number(arg('iv', 0.5));

const MODULES = { A: 'sf_call_a', B: 'sf_call_b', C: 'sf_call_c', D: 'sf_call_d' };
const WITNESSES = { A: 'SF_CALL_A', B: 'SF_CALL_B', C: 'SF_CALL_C', D: 'SF_CALL_D' };
const SERIES_OBJECT = requireEnv(`NEXT_PUBLIC_SERIES_${seriesKey}`);
const POOL_ID = requireEnv(`NEXT_PUBLIC_POOL_SERIES_${seriesKey}`);
const FEED = requireEnv('NEXT_PUBLIC_SATOSHIFLOW_PRICE_FEED');

const baseKey = `SFCALL_${seriesKey}`;
const poolKey = `${baseKey}_DBUSDC`;

const keypair = makeKeypair();
const address = keypair.toSuiAddress();

const coins = {
  ...testnetCoins,
  [baseKey]: {
    address: PACKAGE,
    type: `${PACKAGE}::${MODULES[seriesKey]}::${WITNESSES[seriesKey]}`,
    scalar: 1e8,
  },
};
const pools = { [poolKey]: { address: POOL_ID, baseCoin: baseKey, quoteCoin: 'DBUSDC' } };

const bootstrap = makeClient(deepbook({ address, coins, pools }));

// The maker needs its own BalanceManager. Reuse one if this script has already
// run; creating a second is harmless but splits the maker's inventory across
// two objects, which then looks like a bug when half the book will not post.
let managerId = (await bootstrap.deepbook.getBalanceManagerIds(address))[0] ?? null;
if (!managerId) {
  const tx = new Transaction();
  tx.add(bootstrap.deepbook.balanceManager.createAndShareBalanceManager());
  const result = await send(bootstrap, tx, keypair, 'create maker BalanceManager');
  managerId = result.createdOne('::balance_manager::BalanceManager');
}
console.log(`Maker BalanceManager ${managerId}\n`);

const client = makeClient(
  deepbook({ address, coins, pools, balanceManagers: { maker: { address: managerId } } }),
);

async function fairValue() {
  const [{ object: seriesObject }, { object: feedObject }] = await Promise.all([
    client.core.getObject({ objectId: SERIES_OBJECT, include: { json: true } }),
    client.core.getObject({ objectId: FEED, include: { json: true } }),
  ]);

  const strike = Number(seriesObject.json.strike_usd) / 100;
  const expiryMs = Number(seriesObject.json.expiry_ms);
  const spot = Number(feedObject.json.price_usd) / 100;
  const timeYears = Math.max(expiryMs - Date.now(), 0) / (365 * 24 * 60 * 60 * 1000);

  return { call: blackScholesCall(spot, strike, timeYears, volatility), spot, strike, timeYears };
}

/** Kept local rather than imported: this file is plain Node, the app is TS. */
function blackScholesCall(spot, strike, timeYears, vol) {
  if (!(spot > 0) || !(strike > 0)) return 0;
  if (timeYears <= 0 || vol <= 0) return Math.max(spot - strike, 0);
  const sqrtT = Math.sqrt(timeYears);
  const d1 = (Math.log(spot / strike) + ((vol * vol) / 2) * timeYears) / (vol * sqrtT);
  const d2 = d1 - vol * sqrtT;
  return spot * normCdf(d1) - strike * normCdf(d2);
}

function normCdf(x) {
  // Abramowitz–Stegun is plenty for quoting; the app's pricer is the precise one.
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989422804014327 * Math.exp((-x * x) / 2);
  const p =
    d * t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x > 0 ? 1 - p : p;
}

async function refresh() {
  const { call, spot, strike, timeYears } = await fairValue();
  if (!(call > 0)) {
    console.log('  fair value is zero — series is deep out of the money or expired; not quoting.');
    return;
  }

  const tx = new Transaction();
  // Replace rather than add, so the book does not accumulate stale levels as
  // the option decays.
  tx.add(client.deepbook.deepBook.cancelAllOrders(poolKey, 'maker'));

  for (let level = 1; level <= levels; level++) {
    const offset = (spreadFraction / 2) * level;
    const bid = call * (1 - offset);
    const ask = call * (1 + offset);

    tx.add(
      client.deepbook.deepBook.placeLimitOrder({
        poolKey,
        balanceManagerKey: 'maker',
        clientOrderId: `mm-bid-${level}-${Date.now()}`,
        price: round2(bid),
        quantity: size * level,
        isBid: true,
        payWithDeep: false,
      }),
    );
    tx.add(
      client.deepbook.deepBook.placeLimitOrder({
        poolKey,
        balanceManagerKey: 'maker',
        clientOrderId: `mm-ask-${level}-${Date.now()}`,
        price: round2(ask),
        quantity: size * level,
        isBid: false,
        payWithDeep: false,
      }),
    );
  }

  console.log(
    `  spot ${formatUsd(usdToFixed(spot))} · strike ${formatUsd(usdToFixed(strike))} · ` +
      `${(timeYears * 365 * 24).toFixed(1)}h left · fair ${formatUsd(usdToFixed(call))}`,
  );
  await send(client, tx, keypair, `quote ${levels} levels each side`);
}

function round2(value) {
  return Math.round(value * 100) / 100;
}

console.log(`Seeding ${poolKey} from ${address}`);
console.log(`  ${levels} levels each side, ${(spreadFraction * 100).toFixed(0)}% spread, ${size} per level\n`);

await refresh();
console.log(`\nRefreshing every ${refreshSeconds}s. Ctrl-C to stop — orders stay resting.\n`);
setInterval(() => {
  refresh().catch((error) => console.error(`  ! ${error.message}`));
}, refreshSeconds * 1000);
