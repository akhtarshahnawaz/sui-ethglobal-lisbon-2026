import { describe, expect, it } from 'vitest';
import {
  formatDuration,
  formatSats,
  formatSatsRaw,
  formatSui,
  parseHbtc,
  ParseAmountError,
  satsToParts,
  truncateMiddle,
  tryParseHbtc,
} from './format';

describe('formatSats', () => {
  it('always renders 8 decimal places so columns do not jitter', () => {
    expect(formatSats(0n)).toBe('0.00000000');
    expect(formatSats(1n)).toBe('0.00000001');
    expect(formatSats(100_000_000n)).toBe('1.00000000');
    expect(formatSats(4_250_000n)).toBe('0.04250000');
  });

  it('groups the integer part', () => {
    expect(formatSats(2_100_000_000_000_000n)).toBe('21,000,000.00000000');
    expect(formatSats(123_456_789_012n)).toBe('1,234.56789012');
  });

  it('handles the dust relay floor', () => {
    expect(formatSats(546n)).toBe('0.00000546');
  });

  it('appends a unit when asked', () => {
    expect(formatSats(4_250_000n, { unit: 'hBTC' })).toBe('0.04250000 hBTC');
    expect(formatSats(4_250_000n, { unit: 'BTC' })).toBe('0.04250000 BTC');
  });

  it('trims only when explicitly asked', () => {
    expect(formatSats(4_250_000n, { trim: true })).toBe('0.0425');
    expect(formatSats(100_000_000n, { trim: true })).toBe('1');
    expect(formatSats(0n, { trim: true })).toBe('0');
  });

  it('handles negatives', () => {
    expect(formatSats(-4_250_000n)).toBe('-0.04250000');
  });
});

describe('satsToParts', () => {
  it('marks where trailing zeros begin so the UI can dim them', () => {
    expect(satsToParts(4_250_000n)).toEqual({
      int: '0',
      frac: '04250000',
      significantFracLength: 4,
      neg: false,
    });
  });

  it('reports zero significant fraction digits for whole amounts', () => {
    expect(satsToParts(100_000_000n).significantFracLength).toBe(0);
  });

  it('keeps all eight digits significant for a single satoshi', () => {
    expect(satsToParts(1n).significantFracLength).toBe(8);
  });
});

describe('parseHbtc', () => {
  it('round-trips against formatSats', () => {
    const values = [0n, 1n, 546n, 4_250_000n, 100_000_000n, 2_100_000_000_000_000n];
    for (const v of values) {
      expect(parseHbtc(formatSats(v))).toBe(v);
    }
  });

  it('parses the forms a user actually types', () => {
    expect(parseHbtc('0.0425')).toBe(4_250_000n);
    expect(parseHbtc('.0425')).toBe(4_250_000n);
    expect(parseHbtc('1')).toBe(100_000_000n);
    expect(parseHbtc('1.')).toBe(100_000_000n);
    expect(parseHbtc('  0.001  ')).toBe(100_000n);
    expect(parseHbtc('1,234.5')).toBe(123_450_000_000n);
  });

  it('rejects more than 8 decimals rather than silently truncating', () => {
    expect(() => parseHbtc('0.000000001')).toThrow(ParseAmountError);
    try {
      parseHbtc('0.000000001');
    } catch (e) {
      expect((e as ParseAmountError).code).toBe('too-precise');
    }
  });

  it('rejects malformed input', () => {
    for (const bad of ['', '.', 'abc', '0.1.2', '1e5', '0x10']) {
      expect(() => parseHbtc(bad)).toThrow(ParseAmountError);
    }
  });

  it('rejects negatives and absurd amounts', () => {
    expect(() => parseHbtc('-1')).toThrow(/negative/i);
    expect(() => parseHbtc('21000001')).toThrow(/supply/i);
  });

  it('accepts exactly 21M BTC', () => {
    expect(parseHbtc('21000000')).toBe(2_100_000_000_000_000n);
  });

  it('tryParseHbtc returns null instead of throwing', () => {
    expect(tryParseHbtc('nonsense')).toBeNull();
    expect(tryParseHbtc('0.5')).toBe(50_000_000n);
  });
});

describe('formatSatsRaw', () => {
  it('groups raw satoshi counts', () => {
    expect(formatSatsRaw(4_250_000n)).toBe('4,250,000');
    expect(formatSatsRaw(546n)).toBe('546');
  });
});

describe('formatSui', () => {
  it('renders MIST as SUI to 4 places', () => {
    expect(formatSui(1_000_000_000n)).toBe('1.0000');
    expect(formatSui(2_500_000n)).toBe('0.0025');
    expect(formatSui(250_000_000n)).toBe('0.2500');
  });
});

describe('truncateMiddle', () => {
  it('shortens long identifiers', () => {
    expect(truncateMiddle('0xfcea10cadbb553c4874201584abf6877', 6, 4)).toBe('0xfcea…6877');
  });

  it('leaves short values alone', () => {
    expect(truncateMiddle('0x1234', 6, 4)).toBe('0x1234');
  });
});

describe('formatDuration', () => {
  it('tightens granularity as the value shrinks', () => {
    expect(formatDuration(90_000_000)).toBe('1d 1h');
    expect(formatDuration(7_200_000)).toBe('2h 0m');
    expect(formatDuration(600_000)).toBe('10m');
    expect(formatDuration(90_000)).toBe('1m 30s');
    expect(formatDuration(9_000)).toBe('9s');
    expect(formatDuration(0)).toBe('0s');
    expect(formatDuration(-5_000)).toBe('0s');
  });
});
