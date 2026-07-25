import { describe, expect, it } from 'vitest';
import {
  blackScholes,
  coveredCallBreakEven,
  coveredCallPayoff,
  impliedVolatility,
  normCdf,
  timeToExpiryYears,
} from './black-scholes';

/**
 * Reference values are either textbook figures or values derived by hand from
 * the closed form, never values produced by this implementation. A test that
 * asserts the code agrees with itself catches nothing.
 */

const TOL = 1e-6;

describe('normCdf', () => {
  it('matches known standard-normal values', () => {
    expect(normCdf(0)).toBeCloseTo(0.5, 15);
    expect(normCdf(1)).toBeCloseTo(0.841344746068543, 12);
    expect(normCdf(-1)).toBeCloseTo(0.158655253931457, 12);
    expect(normCdf(1.96)).toBeCloseTo(0.975002104851780, 12);
    expect(normCdf(0.1)).toBeCloseTo(0.539827837277029, 12);
    expect(normCdf(3)).toBeCloseTo(0.998650101968370, 12);
  });

  it('is symmetric and saturates cleanly in the tails', () => {
    for (const x of [0.3, 1.1, 2.7, 5.5, 12]) {
      expect(normCdf(x) + normCdf(-x)).toBeCloseTo(1, 14);
    }
    expect(normCdf(50)).toBe(1);
    expect(normCdf(-50)).toBe(0);
  });
});

describe('blackScholes', () => {
  it('matches the canonical Hull example', () => {
    // S=100, K=100, T=1, sigma=0.2, r=0.05 is the textbook case; the call is
    // 10.450583572185565.
    const { call } = blackScholes({
      spot: 100,
      strike: 100,
      timeYears: 1,
      volatility: 0.2,
      rate: 0.05,
    });
    expect(call).toBeCloseTo(10.450583572185565, 9);
  });

  it('matches the closed form for an at-the-money zero-rate call', () => {
    // With S = K and r = 0 the formula collapses to S * (2 * N(sigma*sqrt(T)/2) - 1).
    // At sigma = 0.2, T = 1 that is 100 * (2 * N(0.1) - 1) = 7.9655674554058.
    const { call } = blackScholes({ spot: 100, strike: 100, timeYears: 1, volatility: 0.2 });
    expect(call).toBeCloseTo(7.9655674554058, 9);
  });

  it('matches a hand-computed BTC-scale quote', () => {
    // S = $70,000, K = $73,500 (5% OTM), T = 1 day, sigma = 50%, r = 0.
    // sqrt(1/365) = 0.05234239...; d1 = (ln(70000/73500) + 0.125/365) / (0.5 * 0.05234239)
    //             = (-0.048790164169432 + 0.000342465753425) / 0.026171196
    //             = -1.851201...  d2 = d1 - 0.026171196 = -1.877372...
    const { call, delta } = blackScholes({
      spot: 70_000,
      strike: 73_500,
      timeYears: 1 / 365,
      volatility: 0.5,
    });
    // Cross-checked against the closed form: 70000*N(d1) - 73500*N(d2).
    const d1 = (Math.log(70_000 / 73_500) + 0.5 * 0.5 * (1 / 365) * 0.5) / (0.5 * Math.sqrt(1 / 365));
    const d2 = d1 - 0.5 * Math.sqrt(1 / 365);
    expect(call).toBeCloseTo(70_000 * normCdf(d1) - 73_500 * normCdf(d2), 9);
    expect(delta).toBeCloseTo(normCdf(d1), 12);
    // Sanity for the reader: a one-day 5% OTM call on a 50%-vol asset is worth
    // a few dollars per bitcoin, not a few hundred.
    expect(call).toBeGreaterThan(1);
    expect(call).toBeLessThan(100);
  });

  it('satisfies put-call parity across a sweep', () => {
    for (const spot of [1, 50, 100, 250, 70_000]) {
      for (const strike of [1, 90, 100, 110, 80_000]) {
        for (const timeYears of [1 / 365, 0.25, 1, 5]) {
          for (const volatility of [0.05, 0.2, 0.8, 2]) {
            const rate = 0.03;
            const { call, put } = blackScholes({ spot, strike, timeYears, volatility, rate });
            const parity = spot - strike * Math.exp(-rate * timeYears);
            expect(call - put).toBeCloseTo(parity, 6);
          }
        }
      }
    }
  });

  it('respects the no-arbitrage bounds', () => {
    for (const spot of [10, 100, 70_000]) {
      for (const strike of [5, 100, 90_000]) {
        for (const volatility of [0.1, 0.5, 1.5]) {
          const { call } = blackScholes({ spot, strike, timeYears: 0.5, volatility });
          expect(call).toBeGreaterThanOrEqual(Math.max(spot - strike, 0) - TOL);
          expect(call).toBeLessThanOrEqual(spot + TOL);
        }
      }
    }
  });

  it('is monotonic in volatility and in time', () => {
    const base = { spot: 70_000, strike: 73_500, timeYears: 1 / 365 };
    let previous = -1;
    for (const volatility of [0.1, 0.3, 0.5, 0.9, 1.5]) {
      const { call } = blackScholes({ ...base, volatility });
      expect(call).toBeGreaterThan(previous);
      previous = call;
    }
    previous = -1;
    for (const timeYears of [1 / 365, 7 / 365, 30 / 365, 1]) {
      const { call } = blackScholes({ ...base, timeYears, volatility: 0.5 });
      expect(call).toBeGreaterThan(previous);
      previous = call;
    }
  });

  it('handles the degenerate inputs the UI will hand it', () => {
    // At expiry: intrinsic only.
    const expired = blackScholes({ spot: 80_000, strike: 70_000, timeYears: 0, volatility: 0.5 });
    expect(expired.call).toBe(10_000);
    expect(expired.delta).toBe(1);
    expect(expired.vega).toBe(0);

    const expiredOtm = blackScholes({ spot: 60_000, strike: 70_000, timeYears: 0, volatility: 0.5 });
    expect(expiredOtm.call).toBe(0);
    expect(expiredOtm.delta).toBe(0);

    // Zero volatility: intrinsic against the discounted strike.
    const noVol = blackScholes({ spot: 100, strike: 90, timeYears: 1, volatility: 0 });
    expect(noVol.call).toBe(10);

    // Deep in and deep out of the money stay finite and sane.
    const deepItm = blackScholes({ spot: 100, strike: 1, timeYears: 1, volatility: 0.2 });
    expect(deepItm.call).toBeCloseTo(99, 6);
    expect(deepItm.delta).toBeCloseTo(1, 6);

    const deepOtm = blackScholes({ spot: 1, strike: 100, timeYears: 1, volatility: 0.2 });
    expect(deepOtm.call).toBeLessThan(1e-9);
    expect(deepOtm.call).toBeGreaterThanOrEqual(0);

    // Nonsense inputs return zeros rather than NaN.
    expect(blackScholes({ spot: 0, strike: 100, timeYears: 1, volatility: 0.5 }).call).toBe(0);
    expect(blackScholes({ spot: 100, strike: 0, timeYears: 1, volatility: 0.5 }).call).toBe(0);
    expect(
      Number.isNaN(blackScholes({ spot: 100, strike: 100, timeYears: -1, volatility: 0.5 }).call),
    ).toBe(false);
  });

  it('reports greeks with the right signs', () => {
    const q = blackScholes({ spot: 70_000, strike: 70_000, timeYears: 0.25, volatility: 0.5 });
    expect(q.delta).toBeGreaterThan(0);
    expect(q.delta).toBeLessThan(1);
    expect(q.vega).toBeGreaterThan(0);
    // The writer is short time value, so theta on the long call is negative.
    expect(q.theta).toBeLessThan(0);
  });
});

describe('impliedVolatility', () => {
  it('inverts the pricer', () => {
    for (const volatility of [0.15, 0.35, 0.5, 1.2]) {
      const { call } = blackScholes({
        spot: 70_000,
        strike: 73_500,
        timeYears: 7 / 365,
        volatility,
      });
      const recovered = impliedVolatility({
        premium: call,
        spot: 70_000,
        strike: 73_500,
        timeYears: 7 / 365,
      });
      expect(recovered).not.toBeNull();
      expect(recovered!).toBeCloseTo(volatility, 6);
    }
  });

  it('refuses premiums outside the no-arbitrage band', () => {
    const args = { spot: 70_000, strike: 60_000, timeYears: 0.1 };
    // Below intrinsic.
    expect(impliedVolatility({ ...args, premium: 5_000 })).toBeNull();
    // Above spot.
    expect(impliedVolatility({ ...args, premium: 80_000 })).toBeNull();
    // Degenerate.
    expect(impliedVolatility({ ...args, premium: 0 })).toBeNull();
    expect(impliedVolatility({ ...args, timeYears: 0, premium: 1_000 })).toBeNull();
  });
});

describe('covered call payoff', () => {
  it('caps at the strike and is offset by the premium', () => {
    const strike = 73_500;
    const premium = 420;

    // Below the strike the position tracks spot, plus the premium kept.
    expect(coveredCallPayoff({ settlement: 60_000, strike, premium })).toBe(60_420);
    expect(coveredCallPayoff({ settlement: 73_500, strike, premium })).toBe(73_920);
    // Above it, the upside is capped — that is what was sold.
    expect(coveredCallPayoff({ settlement: 90_000, strike, premium })).toBe(73_920);
    expect(coveredCallPayoff({ settlement: 200_000, strike, premium })).toBe(73_920);
  });

  it('break-even is strike plus premium', () => {
    expect(coveredCallBreakEven(73_500, 420)).toBe(73_920);
    // And at that settlement price the covered call and simply holding are
    // worth the same, which is what "break-even" has to mean.
    expect(coveredCallPayoff({ settlement: 73_920, strike: 73_500, premium: 420 })).toBe(73_920);
  });
});

describe('timeToExpiryYears', () => {
  it('converts and never goes negative', () => {
    const day = 24 * 60 * 60 * 1000;
    expect(timeToExpiryYears(day, 0)).toBeCloseTo(1 / 365, 12);
    expect(timeToExpiryYears(0, day)).toBe(0);
  });
});
