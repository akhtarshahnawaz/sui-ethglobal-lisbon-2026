/**
 * Acquire DEEP and DBUSDC by swapping faucet SUI through DeepBook itself.
 *
 * Run:
 *   SUI_SECRET_KEY=… node scripts/seed-deep.mjs --sui 60 --deep-share 0.7
 *
 * ## Why this exists
 *
 * Creating a DeepBook pool costs 500 DEEP, and there is no DEEP faucet. But
 * `DEEP_SUI` and `SUI_DBUSDC` pools do exist on testnet, so DEEP and DBUSDC are
 * both reachable from faucet SUI without depending on anybody's tap. That is
 * the single fact that de-risks the whole of the DeepBook half of this phase.
 *
 * Budget: 500 DEEP per pool. Four series pools would be 2,000 DEEP, which is
 * not a sensible thing to try to swap out of a testnet book — create the pool
 * for the demo series first and add others only if the swaps come back cheap.
 */
import { deepbook } from '@mysten/deepbook-v3';
import { Transaction } from '@mysten/sui/transactions';
import { makeClient, makeKeypair, send, arg } from './lib/sf.mjs';

const suiToSpend = Number(arg('sui', 40));
const deepShare = Number(arg('deep-share', 0.7));
/** Slippage floor. Zero would accept any fill, which on a thin book is a gift. */
const minOutFactor = Number(arg('min-out-factor', 0.9));

const keypair = makeKeypair();
const address = keypair.toSuiAddress();
const client = makeClient(deepbook({ address }));

const forDeep = suiToSpend * deepShare;
const forUsdc = suiToSpend - forDeep;

console.log(`Swapping ${suiToSpend} SUI as ${address}`);
console.log(`  ${forDeep.toFixed(2)} SUI -> DEEP   (DEEP_SUI, quote for base)`);
console.log(`  ${forUsdc.toFixed(2)} SUI -> DBUSDC (SUI_DBUSDC, base for quote)\n`);

// Quote first, so `minOut` is a real slippage bound rather than a guess.
const deepQuote = await client.deepbook.getBaseQuantityOut('DEEP_SUI', forDeep);
const usdcQuote = await client.deepbook.getQuoteQuantityOut('SUI_DBUSDC', forUsdc);

console.log(`  quoted: ${deepQuote.baseOut.toFixed(4)} DEEP, ${usdcQuote.quoteOut.toFixed(4)} DBUSDC`);

if (deepQuote.baseOut < 500) {
  console.warn(
    `\n  ⚠ this swap yields ${deepQuote.baseOut.toFixed(1)} DEEP, under the 500 a pool costs.\n` +
      `    Either raise --sui, or accept the plan's fallback and create one pool only.\n`,
  );
}

const tx = new Transaction();

// DEEP is the base of DEEP_SUI, so buying it means spending the quote.
const [deepBase, deepQuoteLeft, deepFee] = tx.add(
  client.deepbook.deepBook.swapExactQuoteForBase({
    poolKey: 'DEEP_SUI',
    amount: forDeep,
    deepAmount: 0,
    minOut: deepQuote.baseOut * minOutFactor,
  }),
);

// DBUSDC is the quote of SUI_DBUSDC, so buying it means spending the base.
const [usdcBaseLeft, usdcQuoteOut, usdcFee] = tx.add(
  client.deepbook.deepBook.swapExactBaseForQuote({
    poolKey: 'SUI_DBUSDC',
    amount: forUsdc,
    deepAmount: 0,
    minOut: usdcQuote.quoteOut * minOutFactor,
  }),
);

// Every coin a swap returns has to be dealt with, including the leftovers and
// the untouched DEEP fee coins — an unhandled result is an unspent value error
// at build time, not a silent loss.
tx.transferObjects(
  [deepBase, deepQuoteLeft, deepFee, usdcBaseLeft, usdcQuoteOut, usdcFee],
  address,
);

await send(client, tx, keypair, 'swap SUI for DEEP and DBUSDC');

const balances = await Promise.all(
  [
    ['DEEP', '0x36dbef866a1d62bf7328989a10fb2f07d769f4ee587c0de4a0a256e57e0a58a8::deep::DEEP'],
    ['DBUSDC', '0xf7152c05930480cd740d7311b5b8b45c6f488e3a53a11c3f74a6fac36a52e0d7::DBUSDC::DBUSDC'],
    ['SUI', '0x2::sui::SUI'],
  ].map(async ([label, coinType]) => {
    const { balance } = await client.core.getBalance({ owner: address, coinType });
    return [label, balance.balance];
  }),
);

console.log('\nBalances now:');
for (const [label, raw] of balances) {
  const scalar = label === 'SUI' ? 1e9 : label === 'DEEP' ? 1e6 : 1e6;
  console.log(`  ${label.padEnd(7)} ${(Number(raw) / scalar).toFixed(4)}`);
}
console.log('\nNext: node scripts/create-pool.mjs --series A\n');
