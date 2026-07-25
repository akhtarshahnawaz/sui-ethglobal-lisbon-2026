/**
 * Money formatting and parsing.
 *
 * THE RULE: amounts are `bigint` base units end-to-end. hBTC has 8 decimals, so
 * its base unit is the satoshi and the Hashi SDK speaks satoshis everywhere.
 * Conversion to a human string happens here and nowhere else.
 *
 * There is no floating-point arithmetic on money in this file or anywhere
 * downstream of it. `0.1 + 0.2 !== 0.3` is funny in a blog post and career-
 * ending in a bridge UI.
 */

export const SATS_PER_BTC = 100_000_000n;
const MIST_PER_SUI = 1_000_000_000n;

/** Digit-group separator, applied to the integer part only. */
function groupDigits(intPart: string): string {
  return intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/**
 * Split a bigint base-unit amount into grouped integer and fixed-width
 * fractional parts. Pure string manipulation — never touches Number.
 */
function splitUnits(value: bigint, decimals: number): { int: string; frac: string; neg: boolean } {
  const neg = value < 0n;
  const abs = neg ? -value : value;
  const divisor = 10n ** BigInt(decimals);
  const int = (abs / divisor).toString();
  const frac = (abs % divisor).toString().padStart(decimals, '0');
  return { int: groupDigits(int), frac, neg };
}

export interface AmountParts {
  /** Grouped integer part, e.g. "1,204". */
  int: string;
  /** Fixed-width fractional digits, e.g. "04250000". */
  frac: string;
  /**
   * Index into `frac` at which trailing zeros begin. The UI dims everything
   * from here on so "0.04250000" reads as 0.0425 without the number changing
   * width as it updates.
   */
  significantFracLength: number;
  neg: boolean;
}

/** Break a satoshi amount into renderable parts. Used by the <Amount> component. */
export function satsToParts(sats: bigint): AmountParts {
  const { int, frac, neg } = splitUnits(sats, 8);
  const trimmed = frac.replace(/0+$/, '');
  return { int, frac, significantFracLength: trimmed.length, neg };
}

export interface FormatSatsOptions {
  /** Append " hBTC" (Sui side) or " BTC" (Bitcoin side). Default: no unit. */
  unit?: 'hBTC' | 'BTC' | null;
  /** Drop trailing zeros entirely. Only for prose — never for tabular figures. */
  trim?: boolean;
}

/**
 * Format satoshis as a decimal BTC-denominated string.
 *
 * Always 8 decimal places unless `trim` is set. Trailing zeros are kept because
 * a fixed-width figure is what stops table columns from jittering.
 */
export function formatSats(sats: bigint, opts: FormatSatsOptions = {}): string {
  const { int, frac, neg } = splitUnits(sats, 8);
  let out = opts.trim ? trimFraction(int, frac) : `${int}.${frac}`;
  if (neg) out = `-${out}`;
  return opts.unit ? `${out} ${opts.unit}` : out;
}

function trimFraction(int: string, frac: string): string {
  const trimmed = frac.replace(/0+$/, '');
  return trimmed.length > 0 ? `${int}.${trimmed}` : int;
}

/** Raw satoshi count with digit grouping, e.g. "4,250,000". */
export function formatSatsRaw(sats: bigint): string {
  const neg = sats < 0n;
  const abs = neg ? -sats : sats;
  return `${neg ? '-' : ''}${groupDigits(abs.toString())}`;
}

/** Format MIST as SUI, 4 decimal places — enough for gas, not noisy. */
export function formatSui(mist: bigint, decimals = 4): string {
  const { int, frac, neg } = splitUnits(mist, 9);
  return `${neg ? '-' : ''}${int}.${frac.slice(0, decimals)}`;
}

export class ParseAmountError extends Error {
  constructor(
    message: string,
    readonly code: 'empty' | 'malformed' | 'too-precise' | 'negative' | 'too-large',
  ) {
    super(message);
    this.name = 'ParseAmountError';
  }
}

/**
 * Parse a user-typed hBTC amount into satoshis.
 *
 * Accepts "0.0425", ".0425", "1", "1,204.5". Rejects anything with more than 8
 * decimal places rather than silently truncating — quietly dropping a digit off
 * someone's withdrawal amount is exactly the class of bug this file exists to
 * prevent.
 */
export function parseHbtc(input: string): bigint {
  const raw = input.trim().replace(/,/g, '');

  if (raw === '' || raw === '.') {
    throw new ParseAmountError('Enter an amount', 'empty');
  }
  if (raw.startsWith('-')) {
    throw new ParseAmountError('Amount cannot be negative', 'negative');
  }
  if (!/^\d*\.?\d*$/.test(raw)) {
    throw new ParseAmountError('Amount must be a number', 'malformed');
  }

  const [intPart = '', fracPart = ''] = raw.split('.');
  if (fracPart.length > 8) {
    throw new ParseAmountError('hBTC has 8 decimal places (1 unit = 1 satoshi)', 'too-precise');
  }

  const sats = BigInt(intPart || '0') * SATS_PER_BTC + BigInt(fracPart.padEnd(8, '0') || '0');

  // 21M BTC. Nothing legitimate exceeds this; a value that does is a paste error.
  if (sats > 2_100_000_000_000_000n) {
    throw new ParseAmountError('Amount exceeds the total Bitcoin supply', 'too-large');
  }
  return sats;
}

/** Best-effort parse for live validation — returns null instead of throwing. */
export function tryParseHbtc(input: string): bigint | null {
  try {
    return parseHbtc(input);
  } catch {
    return null;
  }
}

/**
 * Shorten a hex identifier for display: 0x1234abcd…ef12.
 * Always pair with a copy button that copies the FULL value.
 */
export function truncateMiddle(value: string, lead = 6, tail = 4): string {
  if (value.length <= lead + tail + 1) return value;
  return `${value.slice(0, lead)}…${value.slice(-tail)}`;
}

/**
 * Human duration from milliseconds. Granularity tightens as it shrinks so a
 * countdown stays useful right up to zero.
 */
export function formatDuration(ms: number): string {
  if (ms <= 0) return '0s';
  const totalSeconds = Math.floor(ms / 1000);
  const d = Math.floor(totalSeconds / 86400);
  const h = Math.floor((totalSeconds % 86400) / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;

  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  if (m >= 5) return `${m}m`;
  if (m > 0) return `${m}m ${s.toString().padStart(2, '0')}s`;
  return `${s}s`;
}

/** "3m ago", "2h ago", "just now". */
export function formatRelative(timestampMs: number, now = Date.now()): string {
  const delta = now - timestampMs;
  if (delta < 45_000) return 'just now';
  return `${formatDuration(delta)} ago`;
}

/** Absolute timestamp for tooltips and detail rows. */
export function formatTimestamp(timestampMs: number): string {
  return new Date(timestampMs).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'medium',
  });
}

/* ── USD ──────────────────────────────────────────────────────────────────
 *
 * Prices and strikes are carried as 2-dp fixed-point bigints — $67,412.00 is
 * 6_741_200n — because that is exactly how the Move contract stores them. The
 * whole point of matching the on-chain representation is that a strike shown
 * on screen and a strike passed into `init_series` cannot drift.
 */

export const USD_SCALAR = 100n;

/** `6_741_200n` -> `"$67,412.00"`. */
export function formatUsd(usd2dp: bigint, opts: { sign?: boolean } = {}): string {
  const neg = usd2dp < 0n;
  const abs = neg ? -usd2dp : usd2dp;
  const whole = abs / USD_SCALAR;
  const cents = abs % USD_SCALAR;
  const body = `$${whole.toLocaleString('en-US')}.${cents.toString().padStart(2, '0')}`;
  if (neg) return `-${body}`;
  return opts.sign && usd2dp > 0n ? `+${body}` : body;
}

/** Compact form for axis labels and dense tables: `"$67.4k"`. */
export function formatUsdCompact(usd2dp: bigint): string {
  const dollars = Number(usd2dp) / 100;
  if (Math.abs(dollars) >= 1000) return `$${(dollars / 1000).toFixed(1)}k`;
  return `$${dollars.toFixed(2)}`;
}

/** A JS number of dollars to the 2-dp fixed point the contract speaks. */
export function usdToFixed(dollars: number): bigint {
  return BigInt(Math.round(dollars * 100));
}

/** The 2-dp fixed point back to a JS number, for arithmetic that is allowed
 * to be approximate — pricing models, chart geometry. Never for a balance. */
export function fixedToUsd(usd2dp: bigint): number {
  return Number(usd2dp) / 100;
}

/**
 * Percentages always carry an explicit sign when they are a delta, because a
 * bare "3.42%" next to a P&L figure is ambiguous and this is a trading UI.
 */
export function formatPercent(fraction: number, opts: { sign?: boolean; dp?: number } = {}): string {
  const { sign = false, dp = 2 } = opts;
  if (!Number.isFinite(fraction)) return '—';
  const value = fraction * 100;
  const body = `${Math.abs(value).toFixed(dp)}%`;
  if (value < 0) return `-${body}`;
  return sign ? `+${body}` : body;
}
