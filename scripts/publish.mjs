/**
 * Publish the `satoshiflow` Move package and stand up the vault and price feed.
 *
 * Run:
 *   SUI_SECRET_KEY=… node scripts/publish.mjs [--sui-path /path/to/sui]
 *
 * Prints the ids to paste into `.env.local`. Publishing twice creates a second,
 * unrelated deployment — the old one keeps working and keeps holding whatever
 * collateral was in it, so do not publish over a live demo without moving the
 * ids across.
 *
 * If the publish landed but the script died before the vault and feed existed,
 * resume against what is already on chain instead of publishing again:
 *
 *   node scripts/publish.mjs --package 0x…
 *
 * ## Re-arming the short-tenor series
 *
 * The plan called for a `redeploy-series-a` script. It cannot exist. Each
 * series' `TreasuryCap` is consumed into its shared `Series` object at
 * initialisation, and a coin type can only be created once by its module's
 * one-time witness — so a second `Series<BTC, SF_CALL_A>` is not constructible
 * without publishing the package again. Re-arming series A therefore means
 * re-running this script and `init-series.mjs`, which is why the whole
 * publish-and-initialise path is two commands rather than a hand-rolled
 * sequence of CLI calls.
 */
import { execFileSync } from 'node:child_process';
import { Transaction } from '@mysten/sui/transactions';
import { makeClient, makeKeypair, send, arg, printEnv, ownedOne } from './lib/sf.mjs';

const SUI = arg('sui-path', process.env.SUI_BIN ?? 'sui');
/** Skip the publish and only do the setup, against a package already on chain. */
const EXISTING_PACKAGE = arg('package');
const PACKAGE_PATH = arg('path', 'move/satoshiflow');
const FEED_SOURCE = arg('feed-source', 'pyth:BTC/USD via satoshiflow reporter');
/** How stale a settlement observation may be relative to expiry. */
const MAX_SETTLEMENT_LAG_MS = Number(arg('max-lag-ms', 6 * 60 * 60 * 1000));

const client = makeClient();
const keypair = makeKeypair();
const sender = keypair.toSuiAddress();

let packageId;
let adminCap;
let oracleCap;

if (EXISTING_PACKAGE) {
  // Resuming: the package is already on chain and its capabilities are already
  // in the operator's account, so read them from there. Publishing again to get
  // a fresh set would leave the first deployment stranded.
  packageId = EXISTING_PACKAGE;
  console.log(`Resuming against ${packageId} as ${sender}\n`);

  adminCap = await ownedOne(client, sender, `${packageId}::vault::AdminCap`);
  oracleCap = await ownedOne(client, sender, `${packageId}::oracle::OracleCap`);
  console.log(`  admin cap   ${adminCap}\n  oracle cap  ${oracleCap}`);
} else {
  console.log(`Publishing ${PACKAGE_PATH} as ${sender}\n`);

  // Compile with the CLI rather than reimplementing the Move build. The CLI is
  // the only thing that knows how to resolve the framework for the network it is
  // publishing to.
  let build;
  try {
    build = JSON.parse(
      execFileSync(SUI, ['move', 'build', '--dump-bytecode-as-base64', '--path', PACKAGE_PATH], {
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
      }),
    );
  } catch (error) {
    console.error(
      `✗ could not build the Move package with "${SUI}".\n` +
        `  Point at a binary with --sui-path or SUI_BIN if it is not on PATH.\n`,
      error.message,
    );
    process.exit(1);
  }

  const publishTx = new Transaction();
  const upgradeCap = publishTx.publish({
    modules: build.modules,
    dependencies: build.dependencies,
  });
  // The upgrade capability has to go somewhere or the transaction does not
  // typecheck. Keeping it means the package stays upgradeable, which matters
  // when a demo series needs re-arming.
  publishTx.transferObjects([upgradeCap], sender);

  const published = await send(client, publishTx, keypair, 'publish');

  packageId = published.packageId();
  if (!packageId) {
    console.error(
      `✗ published, but could not find the package id in the effects of ${published.digest}.\n` +
        `  The package exists. Read its id off the explorer and re-run with\n` +
        `  --package <id> rather than publishing a second time.`,
    );
    process.exit(1);
  }
  console.log(`  package  ${packageId}`);

  adminCap = published.createdOne('::vault::AdminCap');
  oracleCap = published.createdOne('::oracle::OracleCap');
}

// Second transaction: create the shared vault and the shared price feed. Both
// need capabilities that only exist once the package's `init` functions have
// run, so this cannot be folded into the publish.
const setupTx = new Transaction();

setupTx.moveCall({
  target: `${packageId}::vault::create`,
  typeArguments: [`${process.env.HBTC_TYPE ?? hbtcType()}`],
  arguments: [setupTx.object(adminCap)],
});

setupTx.moveCall({
  target: `${packageId}::oracle::create_feed`,
  arguments: [
    setupTx.object(oracleCap),
    setupTx.pure.vector('u8', Array.from(new TextEncoder().encode(FEED_SOURCE))),
    setupTx.pure.u64(MAX_SETTLEMENT_LAG_MS),
  ],
});

const setup = await send(client, setupTx, keypair, 'create vault + price feed');
const vaultId = setup.createdOne('::vault::Vault<');
const feedId = setup.createdOne('::oracle::PriceFeed');

printEnv({
  NEXT_PUBLIC_SATOSHIFLOW_PACKAGE: packageId,
  NEXT_PUBLIC_SATOSHIFLOW_VAULT: vaultId,
  NEXT_PUBLIC_SATOSHIFLOW_PRICE_FEED: feedId,
  SATOSHIFLOW_ADMIN_CAP: adminCap,
  SATOSHIFLOW_ORACLE_CAP: oracleCap,
});

console.log('Next: node scripts/init-series.mjs --spot <live BTC price>\n');

/** hBTC on Sui testnet. Overridable for a local Hashi deployment. */
function hbtcType() {
  return '0xfcea10cadbb553c4874201584abf68771592678952efd957b2e82c010c7f4360::btc::BTC';
}
