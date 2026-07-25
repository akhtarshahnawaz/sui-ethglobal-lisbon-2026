/**
 * Error normalisation.
 *
 * Three tiers, and every error that reaches a user lands in exactly one:
 *
 *   preflight  something we could check before signing. Renders inline on the
 *              offending field; the submit button should already be disabled.
 *              Most errors should be here.
 *   signing    the user rejected, or the wallet went away. Not alarming.
 *              Preserve their input and let them retry.
 *   onchain    the transaction aborted. Show the digest and let them copy
 *              diagnostics. Never show a raw stack trace.
 *
 * Anything we cannot classify becomes `unknown` with a generic message, but we
 * keep the original around for the copy-diagnostics affordance.
 */

import {
  AmountBelowMinimumError,
  HashiConfigError,
  HashiFetchError,
  HashiGuardianError,
  HashiPausedError,
  InvalidBitcoinAddressError,
  InvalidParamsError,
} from '@mysten/hashi';
import { ParseAmountError } from '@/lib/format';

export type ErrorTier = 'preflight' | 'signing' | 'onchain' | 'network' | 'unknown';

export interface NormalisedError {
  tier: ErrorTier;
  /** One line, sentence case, no trailing period unless multi-sentence. */
  title: string;
  /** What to do next. Optional but strongly preferred. */
  detail?: string;
  /** Raw text for the copy-diagnostics button. */
  raw: string;
}

function raw(error: unknown): string {
  if (error instanceof Error) {
    return `${error.name}: ${error.message}${error.stack ? `\n${error.stack}` : ''}`;
  }
  return String(error);
}

/** Wallet rejections arrive as plain Errors with inconsistent wording. */
function isUserRejection(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return /reject|denied|cancell?ed|user refused/i.test(error.message);
}

export function normaliseError(error: unknown): NormalisedError {
  const r = raw(error);

  if (isUserRejection(error)) {
    return {
      tier: 'signing',
      title: 'Transaction cancelled',
      detail: 'You rejected the request in your wallet. Nothing was submitted.',
      raw: r,
    };
  }

  if (error instanceof ParseAmountError) {
    return { tier: 'preflight', title: error.message, raw: r };
  }

  if (error instanceof AmountBelowMinimumError) {
    const v = error.violations[0];
    return {
      tier: 'preflight',
      title: 'Amount is below the protocol minimum',
      detail: v
        ? `This output is ${v.amount} sats; the minimum is ${v.minimum} sats.`
        : undefined,
      raw: r,
    };
  }

  if (error instanceof InvalidBitcoinAddressError) {
    return {
      tier: 'preflight',
      title: 'That is not a valid signet Bitcoin address',
      detail:
        'Hashi testnet settles on Bitcoin signet. Addresses start with tb1q (native segwit) ' +
        'or tb1p (taproot).',
      raw: r,
    };
  }

  if (error instanceof InvalidParamsError) {
    return {
      tier: 'preflight',
      title: 'Those transaction details are not valid',
      detail: error.message,
      raw: r,
    };
  }

  if (error instanceof HashiPausedError) {
    return {
      tier: 'preflight',
      title: 'The Hashi protocol is paused',
      detail: 'Deposits and withdrawals are halted by governance. Try again later.',
      raw: r,
    };
  }

  if (error instanceof HashiGuardianError) {
    return {
      tier: 'network',
      title: 'Guardian service is unavailable',
      detail: 'Withdrawal capacity cannot be shown right now. Everything else still works.',
      raw: r,
    };
  }

  if (error instanceof HashiFetchError || error instanceof HashiConfigError) {
    return {
      tier: 'network',
      title: 'Could not read the Hashi protocol state',
      detail: 'The Sui node may be unreachable. Retrying automatically.',
      raw: r,
    };
  }

  if (error instanceof Error && /fetch|network|ECONNREFUSED|timeout/i.test(error.message)) {
    return {
      tier: 'network',
      title: 'Network request failed',
      detail: 'Check your connection. This will retry on its own.',
      raw: r,
    };
  }

  // Move aborts surface with the module and code embedded in the message.
  if (error instanceof Error && /MoveAbort|abort_code|VMVerification/i.test(error.message)) {
    return {
      tier: 'onchain',
      title: 'The transaction was rejected on-chain',
      detail: 'Nothing was transferred. Copy the diagnostics below if you want to report this.',
      raw: r,
    };
  }

  return {
    tier: 'unknown',
    title: 'Something failed unexpectedly',
    detail: 'Copy the diagnostics below if this keeps happening.',
    raw: r,
  };
}
