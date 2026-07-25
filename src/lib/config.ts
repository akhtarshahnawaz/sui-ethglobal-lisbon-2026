/**
 * Network configuration and protocol constants.
 *
 * This is the only place in the app where a chain identifier is written down.
 * Nothing else hardcodes a package ID, coin type, or decimal scalar.
 *
 * Values verified 2026-07-25 against:
 *   - ts-sdks/packages/hashi/src/constants.ts
 *   - hashi/packages/hashi/Published.toml
 *   - hashi/packages/hashi/sources/btc/btc.move
 */

export const SUI_NETWORK = 'testnet' as const;

export const SUI_FULLNODE_URL =
  process.env.NEXT_PUBLIC_SUI_FULLNODE_URL ?? 'https://fullnode.testnet.sui.io:443';

/**
 * Hashi testnet is wired to Bitcoin SIGNET, not mainnet and not testnet3.
 * This trips people up constantly — signet addresses share the `tb` HRP with
 * testnet3, so a testnet3 address will pass bech32 validation and then send
 * coins into a void.
 */
export const BITCOIN_NETWORK = 'signet' as const;

/**
 * Hashi deployment on Sui testnet.
 *
 * The SDK auto-resolves these from the client's network, so we do NOT pass them
 * to `hashi()` — a Hashi redeploy would otherwise strand us on a dead package.
 * They are recorded here only so we can assert what the SDK resolved and catch
 * a silent switch. See assertHashiDeployment().
 */
export const HASHI_TESTNET = {
  packageId: '0xfcea10cadbb553c4874201584abf68771592678952efd957b2e82c010c7f4360',
  hashiObjectId: '0x22c0ce66ce09df2dc88a31bd320d4177b766518b9b88010368cfbdcd724528f8',
} as const;

/** hBTC. Module is `btc`, struct is `BTC`, symbol is `hBTC`. Always render "hBTC". */
export const HBTC = {
  type: `${HASHI_TESTNET.packageId}::btc::BTC`,
  symbol: 'hBTC',
  /** 8 decimals means the base unit IS the satoshi. */
  decimals: 8,
} as const;

export const SUI_DECIMALS = 9;

/**
 * Bitcoin dust relay floor, mirrors DUST_RELAY_MIN_VALUE in hashi::btc_config.
 * The on-chain deposit and withdrawal minimums are never below this.
 */
export const DUST_RELAY_MIN_VALUE = 546n;

/** Browser-callable Bitcoin signet explorer, proxied through /api/btc. */
export const MEMPOOL_WEB = process.env.NEXT_PUBLIC_MEMPOOL_WEB ?? 'https://mempool.space/signet';

export const SUI_EXPLORER = 'https://suiscan.xyz/testnet';

export function suiTxUrl(digest: string) {
  return `${SUI_EXPLORER}/tx/${digest}`;
}

export function suiAddressUrl(address: string) {
  return `${SUI_EXPLORER}/account/${address}`;
}

export function btcTxUrl(txid: string) {
  return `${MEMPOOL_WEB}/tx/${txid}`;
}

export function btcAddressUrl(address: string) {
  return `${MEMPOOL_WEB}/address/${address}`;
}

/**
 * Sanity-check what the SDK resolved against what we expect. Called once at
 * startup. A mismatch is not fatal — Hashi is three days old and may well
 * redeploy — but it must be loud, because every recorded transaction in our
 * docs would then point at a different package.
 */
export function assertHashiDeployment(resolved: { packageId?: string; hashiObjectId?: string }) {
  const drift: string[] = [];
  if (resolved.packageId && resolved.packageId !== HASHI_TESTNET.packageId) {
    drift.push(`packageId: expected ${HASHI_TESTNET.packageId}, got ${resolved.packageId}`);
  }
  if (resolved.hashiObjectId && resolved.hashiObjectId !== HASHI_TESTNET.hashiObjectId) {
    drift.push(
      `hashiObjectId: expected ${HASHI_TESTNET.hashiObjectId}, got ${resolved.hashiObjectId}`,
    );
  }
  if (drift.length > 0) {
    console.warn(
      '[satoshiflow] Hashi deployment drift detected — the protocol appears to have been ' +
        'redeployed since these constants were recorded:\n  ' +
        drift.join('\n  '),
    );
  }
  return drift;
}
