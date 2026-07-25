import { describe, expect, it } from 'vitest';
import {
  canWrite,
  deductionForSats,
  payoutForSats,
  reclaimableSats,
  seriesPhase,
  writeBlockedReason,
  type OnChainSeries,
} from './series';

/**
 * These are the same hand calculations the Move tests assert against. That is
 * the point of the file: the number the UI shows before signing and the number
 * the contract pays after signing are checked against one shared reference,
 * not against each other.
 */

const ONE_BTC = 100_000_000n;
const STRIKE = 7_000_000n; // $70,000.00

function series(overrides: Partial<OnChainSeries> = {}): OnChainSeries {
  return {
    objectId: '0xseries',
    symbol: 'sfCALL-A',
    strikeUsd: STRIKE,
    expiryMs: 2_000,
    settled: false,
    settlementUsd: 0n,
    settlementObservedAtMs: 0,
    settlementSource: '',
    totalWritten: 0n,
    totalExercised: 0n,
    totalReclaimed: 0n,
    outstandingSupply: 0n,
    ...overrides,
  };
}

describe('payoutForSats', () => {
  it('matches the worked example', () => {
    // 1 BTC, $70k strike, $80k settlement: $10,000 of intrinsic at $80,000
    // per BTC is 0.125 BTC.
    expect(payoutForSats(ONE_BTC, STRIKE, 8_000_000n)).toBe(12_500_000n);
  });

  it('is zero at or below the strike', () => {
    expect(payoutForSats(ONE_BTC, STRIKE, STRIKE)).toBe(0n);
    expect(payoutForSats(ONE_BTC, STRIKE, 6_999_999n)).toBe(0n);
    expect(payoutForSats(ONE_BTC, STRIKE, 1n)).toBe(0n);
  });

  it('floors, one cent in the money', () => {
    expect(payoutForSats(ONE_BTC, STRIKE, 7_000_001n)).toBe(14n);
  });

  it('handles a ten-fold move', () => {
    expect(payoutForSats(ONE_BTC, STRIKE, 70_000_000n)).toBe(90_000_000n);
  });

  it('does not lose precision at full supply', () => {
    // Every satoshi that will ever exist. In JS `number` this would have
    // silently rounded three digits ago.
    const allOfBitcoin = 2_100_000_000_000_000n;
    expect(payoutForSats(allOfBitcoin, STRIKE, 100_000_000n)).toBe(1_953_000_000_000_000n);
  });
});

describe('deductionForSats', () => {
  it('rounds up where the payout rounds down', () => {
    expect(deductionForSats(ONE_BTC, STRIKE, 7_000_001n)).toBe(15n);
    expect(payoutForSats(ONE_BTC, STRIKE, 7_000_001n)).toBe(14n);
  });

  it('never charges less than the matching payout', () => {
    // The property the vault's solvency rests on, swept over sizes and prices.
    for (let size = 1n; size <= 1_000_000n; size *= 7n) {
      for (let s = 7_000_001n; s <= 20_000_000n; s += 1_337_113n) {
        const payout = payoutForSats(size, STRIKE, s);
        const deduction = deductionForSats(size, STRIKE, s);
        expect(deduction).toBeGreaterThanOrEqual(payout);
        expect(deduction - payout).toBeLessThanOrEqual(1n);
      }
    }
  });

  it('leaves the writer with the strike value when in the money', () => {
    // 1 BTC at $70k strike, $80k settlement: 0.875 BTC back, which is exactly
    // $70,000 at the settlement price.
    expect(ONE_BTC - deductionForSats(ONE_BTC, STRIKE, 8_000_000n)).toBe(87_500_000n);
  });

  it('reproduces the fragmented-writer case from the Move solvency test', () => {
    // Twenty writers locking 1..20 sats, settlement exactly 2x the strike.
    let deductions = 0n;
    let total = 0n;
    for (let j = 1n; j <= 20n; j++) {
      total += j;
      deductions += deductionForSats(j, 1_000_000n, 2_000_000n);
    }
    expect(total).toBe(210n);
    // sum(ceil(j/2)) for j = 1..20.
    expect(deductions).toBe(110n);

    const reclaims = total - deductions;
    const holderPayout = payoutForSats(total, 1_000_000n, 2_000_000n);
    expect(holderPayout).toBe(105n);
    expect(reclaims + holderPayout).toBe(205n);
    expect(reclaims + holderPayout).toBeLessThanOrEqual(total);
  });
});

describe('reclaimableSats', () => {
  it('is nothing before settlement', () => {
    expect(reclaimableSats(ONE_BTC, series())).toBe(0n);
  });

  it('is everything when the series expired worthless', () => {
    const s = series({ settled: true, settlementUsd: 6_500_000n });
    expect(reclaimableSats(ONE_BTC, s)).toBe(ONE_BTC);
  });

  it('is collateral less the deduction when in the money', () => {
    const s = series({ settled: true, settlementUsd: 8_000_000n });
    expect(reclaimableSats(ONE_BTC, s)).toBe(87_500_000n);
  });
});

describe('seriesPhase', () => {
  it('walks the four states', () => {
    expect(seriesPhase(series(), 1_000)).toBe('live');
    expect(seriesPhase(series(), 2_000)).toBe('awaiting-settlement');
    expect(seriesPhase(series({ settled: true, settlementUsd: 8_000_000n }), 3_000)).toBe(
      'settled-itm',
    );
    expect(seriesPhase(series({ settled: true, settlementUsd: 6_000_000n }), 3_000)).toBe(
      'settled-otm',
    );
    // Settling exactly at the strike is worthless, not in the money.
    expect(seriesPhase(series({ settled: true, settlementUsd: STRIKE }), 3_000)).toBe('settled-otm');
  });
});

describe('writeBlockedReason', () => {
  it('names the reason rather than just disabling', () => {
    const live = series();
    expect(writeBlockedReason(live, 1_000, ONE_BTC, ONE_BTC)).toBeNull();
    expect(writeBlockedReason(live, 1_000, ONE_BTC, 0n)).toMatch(/amount of hBTC/);
    expect(writeBlockedReason(live, 1_000, 1n, ONE_BTC)).toMatch(/do not hold/);
    expect(writeBlockedReason(live, 2_000, ONE_BTC, ONE_BTC)).toMatch(/awaiting settlement/);
    expect(
      writeBlockedReason(series({ settled: true, settlementUsd: 8_000_000n }), 3_000, ONE_BTC, ONE_BTC),
    ).toMatch(/has settled/);
  });

  it('agrees with canWrite', () => {
    expect(canWrite(series(), 1_000)).toBe(true);
    expect(canWrite(series(), 2_000)).toBe(false);
  });
});
