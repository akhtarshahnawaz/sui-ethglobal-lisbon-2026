import { describe, expect, it } from 'vitest';
import { checkBitcoinAddress } from './address';

/**
 * Signet addresses. The taproot one is a real deposit address derived by the
 * Hashi SDK during the S-1 spike, so it is known-good against the same codec
 * the withdrawal path uses.
 */
const P2TR = 'tb1p9wksr837vvdtqf7s9vsz478h4r70ctls5pgewexc26ws77xjgzdqswkphx';
const P2WPKH = 'tb1qg3lau83hm9e9tdvzr5k7aqtw3uv0dwkfct4xdn';

describe('checkBitcoinAddress', () => {
  it('accepts taproot', () => {
    const result = checkBitcoinAddress(P2TR);
    expect(result.ok).toBe(true);
    expect(result.kind).toBe('p2tr');
    expect(result.program).toHaveLength(32);
  });

  it('accepts native segwit', () => {
    const result = checkBitcoinAddress(P2WPKH);
    expect(result.ok).toBe(true);
    expect(result.kind).toBe('p2wpkh');
    expect(result.program).toHaveLength(20);
  });

  it('tolerates surrounding whitespace from a paste', () => {
    expect(checkBitcoinAddress(`  ${P2TR}  `).ok).toBe(true);
  });

  it('names the network when given a mainnet address', () => {
    const result = checkBitcoinAddress('bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq');
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/mainnet/i);
  });

  it('rejects regtest', () => {
    expect(checkBitcoinAddress('bcrt1qw508d6qejxtdg4y5r3zarvary0c5xw7kygt080').error).toMatch(
      /regtest/i,
    );
  });

  it('rejects legacy base58 with a pointer to what does work', () => {
    const result = checkBitcoinAddress('mipcBbFg9gMiCh81Kj8tqqdgoZub1ZJRfn');
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/legacy/i);
  });

  it('rejects a corrupted checksum', () => {
    // Last character flipped — bech32m should catch this.
    const corrupted = `${P2TR.slice(0, -1)}${P2TR.endsWith('x') ? 'y' : 'x'}`;
    expect(checkBitcoinAddress(corrupted).ok).toBe(false);
  });

  it('returns a blank error for empty input so the field starts clean', () => {
    const result = checkBitcoinAddress('');
    expect(result.ok).toBe(false);
    expect(result.error).toBe('');
  });
});
