'use client';

/**
 * Local record of in-flight bridge operations.
 *
 * A deposit takes roughly 70 minutes end to end (6 signet confirmations plus a
 * 10 minute committee delay). Nobody sits and watches that, so the tab will be
 * closed and reopened mid-flight and the app has to pick the thread back up.
 *
 * On-chain state is the truth; this is a latency optimisation and, more
 * importantly, a bridge across the window where a deposit exists on Bitcoin but
 * has not yet been recorded on Sui — during which `transactionHistory` knows
 * nothing about it.
 *
 * Keyed by Sui address so switching accounts does not leak one user's in-flight
 * operations into another's view.
 */

const KEY = 'satoshiflow.tracked.v1';

export interface TrackedDeposit {
  kind: 'deposit';
  suiDigest: string;
  btcTxid: string;
  vouts: number[];
  amountSats: string;
  startedAt: number;
}

export interface TrackedWithdrawal {
  kind: 'withdrawal';
  suiDigest: string;
  requestId: string | null;
  bitcoinAddress: string;
  amountSats: string;
  startedAt: number;
}

export type TrackedOperation = TrackedDeposit | TrackedWithdrawal;

type Store = Record<string, TrackedOperation[]>;

function read(): Store {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Store) : {};
  } catch {
    // Corrupt or unavailable storage must never break the app; the chain is
    // still the source of truth and history will recover the record.
    return {};
  }
}

function write(store: Store) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(KEY, JSON.stringify(store));
  } catch {
    /* quota or private mode — non-fatal */
  }
}

export function getTracked(address: string): TrackedOperation[] {
  return read()[address] ?? [];
}

export function trackOperation(address: string, operation: TrackedOperation) {
  const store = read();
  const existing = store[address] ?? [];
  // Digest is unique per submission, so this is idempotent under double-submit.
  if (existing.some((entry) => entry.suiDigest === operation.suiDigest)) return;
  store[address] = [operation, ...existing].slice(0, 50);
  write(store);
}

export function untrackOperation(address: string, digest: string) {
  const store = read();
  const existing = store[address];
  if (!existing) return;
  store[address] = existing.filter((entry) => entry.suiDigest !== digest);
  write(store);
}

/** Drop anything older than a day — it has long since reached a terminal state. */
export function pruneTracked(address: string, maxAgeMs = 86_400_000) {
  const store = read();
  const existing = store[address];
  if (!existing) return;
  const cutoff = Date.now() - maxAgeMs;
  store[address] = existing.filter((entry) => entry.startedAt >= cutoff);
  write(store);
}
