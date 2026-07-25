import { bitcoinAddressToWitnessProgram } from '@mysten/hashi';
import { BITCOIN_NETWORK } from '@/lib/config';

/**
 * Bitcoin address validation for the withdrawal form.
 *
 * The SDK decodes bech32/bech32m client-side and throws before signing, so we
 * reuse exactly that codec rather than writing a second one — a validator that
 * disagrees with the thing doing the real check is worse than no validator.
 *
 * The trap worth knowing: signet and testnet3 share the `tb` HRP. A testnet3
 * address is therefore indistinguishable from a signet address by validation
 * alone, and coins sent from a testnet3 wallet will simply never arrive. The
 * form says so; validation cannot catch it.
 */

export type AddressKind = 'p2wpkh' | 'p2tr' | 'unknown';

export interface AddressCheck {
  ok: boolean;
  kind: AddressKind;
  /** Witness program bytes, ready for tx.requestWithdrawal. */
  program?: Uint8Array;
  error?: string;
}

export function checkBitcoinAddress(input: string): AddressCheck {
  const address = input.trim();

  if (address === '') {
    return { ok: false, kind: 'unknown', error: '' };
  }

  // Give a specific message for the two mistakes people actually make, rather
  // than letting them fall through to a generic bech32 failure.
  if (/^(bc1|[13])/.test(address)) {
    return {
      ok: false,
      kind: 'unknown',
      error: 'That is a Bitcoin mainnet address. This bridge settles on signet.',
    };
  }
  if (/^bcrt1/.test(address)) {
    return { ok: false, kind: 'unknown', error: 'That is a regtest address, not signet.' };
  }
  if (/^[mn2]/.test(address)) {
    return {
      ok: false,
      kind: 'unknown',
      error: 'Legacy addresses are not supported. Use a native segwit (tb1q) or taproot (tb1p) address.',
    };
  }

  try {
    const { version, program } = bitcoinAddressToWitnessProgram(address, BITCOIN_NETWORK);
    const kind: AddressKind =
      version === 1 && program.length === 32
        ? 'p2tr'
        : version === 0 && program.length === 20
          ? 'p2wpkh'
          : 'unknown';

    if (kind === 'unknown') {
      return {
        ok: false,
        kind,
        error: 'Unsupported address type. Use native segwit (tb1q) or taproot (tb1p).',
      };
    }

    return { ok: true, kind, program };
  } catch {
    return {
      ok: false,
      kind: 'unknown',
      error: 'Not a valid signet address. Check for a typo — bech32 has a checksum.',
    };
  }
}

export const ADDRESS_KIND_LABEL: Record<AddressKind, string> = {
  p2wpkh: 'Native SegWit',
  p2tr: 'Taproot',
  unknown: 'Unknown',
};
