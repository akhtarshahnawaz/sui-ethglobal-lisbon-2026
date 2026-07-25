/**
 * Black–Scholes reference pricing for the covered-call flow.
 *
 * # This is advisory, and the UI says so
 *
 * Nothing here is authoritative. The premium a writer actually receives is
 * whatever the DeepBook order book fills their ask at. What this module
 * provides is a fair-value reference to pre-fill that ask with, and an implied
 * volatility to read back off the book once it has quotes — which is the more
 * interesting direction, because it turns an order book into a statement about
 * what the market thinks BTC will do.
 *
 * A hackathon project claiming an authoritative on-chain options pricer would
 * be overclaiming. "Here is a fair-value reference; the market sets the real
 * price" is both true and the way an actual desk talks.
 *
 * # Conventions
 *
 * Everything here is in plain JS numbers and natural units: spot and strike in
 * dollars, time in years, volatility as an annualised fraction (0.5 = 50%).
 * Conversion from the contract's 2-dp fixed point happens at the call site, so
 * this file stays a pure maths module that can be tested against textbook
 * values without any chain concepts in the way.
 *
 * The risk-free rate defaults to zero. On a testnet with no funding market
 * there is no rate to observe, and inventing one would move the quoted premium
 * without making it more correct.
 */

export const YEAR_MS = 365 * 24 * 60 * 60 * 1000;

/** Default annualised vol for BTC. Shown and adjustable in the UI, never hidden. */
export const DEFAULT_IV = 0.5;

export interface BlackScholesInput {
  /** Spot price in dollars. */
  spot: number;
  /** Strike price in dollars. */
  strike: number;
  /** Time to expiry in years. */
  timeYears: number;
  /** Annualised volatility as a fraction. */
  volatility: number;
  /** Continuously-compounded risk-free rate. Defaults to 0. */
  rate?: number;
}

export interface OptionQuote {
  /** Call premium per unit of underlying, in dollars. */
  call: number;
  /** Put premium, kept because parity is the cheapest correctness check there is. */
  put: number;
  /** dCall/dSpot. The hedge ratio, and the honest way to describe assignment risk. */
  delta: number;
  /** dCall/dVol per 1 percentage point of vol. */
  vega: number;
  /** dCall/dTime per day, negative — what the writer earns by waiting. */
  theta: number;
  d1: number;
  d2: number;
}

/**
 * Standard normal CDF, Hart's 1968 rational approximation.
 *
 * Accurate to roughly 1e-15 across the whole range, which matters because the
 * plan asks for agreement with textbook Black–Scholes values to 1e-6 and the
 * usual Abramowitz–Stegun 5-term approximation tops out around 1e-7 — close
 * enough to fail intermittently rather than obviously.
 */
export function normCdf(x: number): number {
  const z = Math.abs(x);
  if (z > 37) return x > 0 ? 1 : 0;

  const e = Math.exp((-z * z) / 2);
  let tail: number;

  if (z < 7.07106781186547) {
    let n = 3.52624965998911e-2 * z + 0.700383064443688;
    n = n * z + 6.37396220353165;
    n = n * z + 33.912866078383;
    n = n * z + 112.079291497871;
    n = n * z + 221.213596169931;
    n = n * z + 220.206867912376;

    let d = 8.83883476483184e-2 * z + 1.75566716318264;
    d = d * z + 16.064177579207;
    d = d * z + 86.7807322029461;
    d = d * z + 296.564248779674;
    d = d * z + 637.333633378831;
    d = d * z + 793.826512519948;
    d = d * z + 440.413735824752;

    tail = (e * n) / d;
  } else {
    // Continued fraction, for the far tail where the rational form loses
    // precision.
    const f = z + 1 / (z + 2 / (z + 3 / (z + 4 / (z + 0.65))));
    tail = e / (f * 2.506628274631);
  }

  return x > 0 ? 1 - tail : tail;
}

/** Standard normal PDF. */
export function normPdf(x: number): number {
  return Math.exp((-x * x) / 2) / Math.sqrt(2 * Math.PI);
}

/**
 * Price a European call and put, with the greeks a writer actually needs.
 *
 * The degenerate cases are handled explicitly rather than left to produce
 * NaN — at expiry, at zero volatility, and at a zero or negative spot, all of
 * which the UI will hand us. A pricing function that returns NaN into a form
 * field is how a demo dies.
 */
export function blackScholes({
  spot,
  strike,
  timeYears,
  volatility,
  rate = 0,
}: BlackScholesInput): OptionQuote {
  const discountedStrike = strike * Math.exp(-rate * timeYears);

  if (!(spot > 0) || !(strike > 0)) {
    return { call: 0, put: 0, delta: 0, vega: 0, theta: 0, d1: 0, d2: 0 };
  }

  // At expiry, or with no volatility, the option is worth its intrinsic value
  // and the delta is a step function.
  if (timeYears <= 0 || volatility <= 0) {
    const call = Math.max(spot - discountedStrike, 0);
    const put = Math.max(discountedStrike - spot, 0);
    const itm = spot > discountedStrike;
    return {
      call,
      put,
      delta: itm ? 1 : 0,
      vega: 0,
      theta: 0,
      d1: itm ? Infinity : -Infinity,
      d2: itm ? Infinity : -Infinity,
    };
  }

  const sqrtT = Math.sqrt(timeYears);
  const sigmaSqrtT = volatility * sqrtT;
  const d1 =
    (Math.log(spot / strike) + (rate + (volatility * volatility) / 2) * timeYears) / sigmaSqrtT;
  const d2 = d1 - sigmaSqrtT;

  const nd1 = normCdf(d1);
  const nd2 = normCdf(d2);
  const call = spot * nd1 - discountedStrike * nd2;
  const put = discountedStrike * normCdf(-d2) - spot * normCdf(-d1);

  return {
    call,
    put,
    delta: nd1,
    // Per percentage point, which is the unit a human reads.
    vega: (spot * normPdf(d1) * sqrtT) / 100,
    // Per day, and negative: the writer is short time value.
    theta:
      (-(spot * normPdf(d1) * volatility) / (2 * sqrtT) - rate * discountedStrike * nd2) / 365,
    d1,
    d2,
  };
}

/**
 * The volatility that would make Black–Scholes agree with a premium the market
 * is actually quoting.
 *
 * This is the number worth putting on screen next to the order book: it turns
 * "the best bid is $1,240" into "the book is pricing 58% annualised vol",
 * which is a claim a reader can evaluate.
 *
 * Bisection rather than Newton. Vega collapses for deep out-of-the-money
 * options, which is exactly where a hackathon demo's order book will be, and a
 * Newton step through a near-zero derivative lands somewhere absurd. Bisection
 * is slower and cannot do that.
 */
export function impliedVolatility({
  premium,
  spot,
  strike,
  timeYears,
  rate = 0,
}: {
  premium: number;
  spot: number;
  strike: number;
  timeYears: number;
  rate?: number;
}): number | null {
  if (!(premium > 0) || !(spot > 0) || !(strike > 0) || !(timeYears > 0)) return null;

  const intrinsic = Math.max(spot - strike * Math.exp(-rate * timeYears), 0);
  // Outside the no-arbitrage band no volatility can reproduce the premium, and
  // returning a number anyway would be a lie with a decimal point on it.
  if (premium <= intrinsic || premium >= spot) return null;

  let low = 1e-6;
  let high = 10;

  for (let i = 0; i < 200; i++) {
    const mid = (low + high) / 2;
    const { call } = blackScholes({ spot, strike, timeYears, volatility: mid, rate });
    if (Math.abs(call - premium) < 1e-10) return mid;
    if (call > premium) high = mid;
    else low = mid;
  }

  return (low + high) / 2;
}

/** Milliseconds to the year fraction Black–Scholes wants. Never negative. */
export function timeToExpiryYears(expiryMs: number, nowMs: number): number {
  return Math.max(expiryMs - nowMs, 0) / YEAR_MS;
}

/**
 * The covered call's payoff at settlement, per unit of underlying, in dollars.
 *
 * Written as the position rather than as the option: what the writer's stack
 * is worth at a given settlement price, given the premium they took in. This
 * is the function the payoff diagram plots, so the diagram cannot disagree
 * with the numbers in the summary next to it.
 */
export function coveredCallPayoff({
  settlement,
  strike,
  premium,
}: {
  settlement: number;
  strike: number;
  /** Premium received per unit, in dollars. */
  premium: number;
}): number {
  return Math.min(settlement, strike) + premium;
}

/** Where the position stops making money relative to simply holding. */
export function coveredCallBreakEven(strike: number, premium: number): number {
  return strike + premium;
}
